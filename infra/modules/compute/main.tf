# ---------------------------------------------------------------------------
# Compute: Elastic Beanstalk (load-balanced, autoscaling, private instances)
#          behind CloudFront (HTTPS for viewers).
#
#  Browser --HTTPS--> CloudFront --HTTP + X-Origin-Verify--> ALB (public subnets)
#          --HTTP:80--> nginx on each instance (private subnets) --> Node app :8080
# ---------------------------------------------------------------------------

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  region     = data.aws_region.current.region
  eb_cname   = "${var.cname_prefix}.${local.region}.elasticbeanstalk.com"
  # Same origin for the SPA and the API (cookies stay SameSite=Strict).
  public_url = "https://${aws_cloudfront_distribution.this.domain_name}"
}

# --- App secret (JWT signing key + origin-verify token) -----------------------------
#
# JWT key: ephemeral + write-only -> never in Terraform state.
# Origin-verify token: CloudFront must know it too (custom origin header) and
# CloudFront's config isn't write-only, so this one value IS in the (encrypted,
# private) state. It's defence in depth, not a credential: the ALB is already
# reachable only from CloudFront's IP ranges; the header additionally proves
# the request came through OUR distribution.

ephemeral "random_password" "jwt" {
  length  = 64
  special = false
}

resource "random_password" "origin_verify" {
  length  = 40
  special = false
  keepers = { version = var.app_secret_version }
}

resource "aws_secretsmanager_secret" "app" {
  name                    = "${var.name}/app"
  description             = "BorrowBox app secrets (JWT signing key, CloudFront origin-verify token). Read by the app at startup."
  recovery_window_in_days = var.secret_recovery_window_days
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string_wo = jsonencode({
    JWT_ACCESS_SECRET    = ephemeral.random_password.jwt.result
    ORIGIN_VERIFY_SECRET = random_password.origin_verify.result
  })
  secret_string_wo_version = var.app_secret_version
}

# --- IAM: instance role ------------------------------------------------------------

data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "instance" {
  name               = "${var.name}-eb-instance-role"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

# AWS-managed policies the EB agent itself needs: download app bundles from the
# elasticbeanstalk-* bucket, stream logs/health to CloudWatch (WebTier), and
# Session Manager shell access instead of SSH keys + port 22 (SSM core).
resource "aws_iam_role_policy_attachment" "instance_webtier" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AWSElasticBeanstalkWebTier"
}

resource "aws_iam_role_policy_attachment" "instance_ssm" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# What the APPLICATION needs, scoped to exact resources.
data "aws_iam_policy_document" "app" {
  statement {
    sid       = "PhotosReadWrite"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${var.photos_bucket_arn}/items/*"]
  }

  statement {
    sid       = "PublishDomainEvents"
    actions   = ["sqs:SendMessage", "sqs:GetQueueAttributes"]
    resources = [var.events_queue_arn]
  }

  statement {
    sid       = "ConsumeJobTicks"
    actions   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"]
    resources = [var.jobs_queue_arn]
  }

  statement {
    sid       = "ReadOwnSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [var.db_secret_arn, aws_secretsmanager_secret.app.arn]
  }

  statement {
    sid       = "SendAccountEmails"
    actions   = ["ses:SendEmail"]
    resources = ["arn:aws:ses:${local.region}:${local.account_id}:identity/*"]
    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [var.sender_email]
    }
  }
}

resource "aws_iam_role_policy" "app" {
  name   = "borrowbox-app"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.app.json
}

resource "aws_iam_instance_profile" "instance" {
  name = "${var.name}-eb-instance-profile"
  role = aws_iam_role.instance.name
}

# --- IAM: EB service role (used by the EB service itself, not the app) ----------------

data "aws_iam_policy_document" "eb_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["elasticbeanstalk.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "sts:ExternalId"
      values   = ["elasticbeanstalk"]
    }
  }
}

resource "aws_iam_role" "service" {
  name               = "${var.name}-eb-service-role"
  assume_role_policy = data.aws_iam_policy_document.eb_assume.json
}

resource "aws_iam_role_policy_attachment" "service_health" {
  role       = aws_iam_role.service.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSElasticBeanstalkEnhancedHealth"
}

resource "aws_iam_role_policy_attachment" "service_updates" {
  role       = aws_iam_role.service.name
  policy_arn = "arn:aws:iam::aws:policy/AWSElasticBeanstalkManagedUpdatesCustomerRolePolicy"
}

# --- Elastic Beanstalk ------------------------------------------------------------------

data "aws_elastic_beanstalk_solution_stack" "node" {
  most_recent = true
  name_regex  = var.solution_stack_regex
}

resource "aws_elastic_beanstalk_application" "this" {
  name        = var.name
  description = "BorrowBox peer-to-peer lending"

  # Keep the bundle bucket from growing forever.
  appversion_lifecycle {
    service_role          = aws_iam_role.service.arn
    max_count             = 15
    delete_source_from_s3 = true
  }
}

locals {
  app_env = {
    NODE_ENV             = "production"
    PORT                 = "8080"
    LOG_LEVEL            = "info"
    LOG_PRETTY           = "false"
    TRUST_PROXY          = "3" # hops seen by node: nginx, ALB, CloudFront edge -> req.ip = real client
    AWS_REGION           = local.region
    WEB_APP_URL          = local.public_url
    API_PUBLIC_URL       = local.public_url
    ALLOWED_EMAIL_DOMAIN = var.allowed_email_domain
    APP_TIMEZONE         = var.app_timezone
    COOKIE_SECURE        = "true"
    COOKIE_SAMESITE      = "strict"
    EMAIL_DRIVER         = "ses"
    EMAIL_FROM           = "BorrowBox <${var.sender_email}>"
    STORAGE_DRIVER       = "s3"
    S3_BUCKET            = var.photos_bucket_name
    S3_REGION            = local.region
    DB_HOST              = var.db_host
    DB_PORT              = tostring(var.db_port)
    DB_NAME              = var.db_name
    DB_SECRET_ARN        = var.db_secret_arn
    APP_SECRET_ARN       = aws_secretsmanager_secret.app.arn
    EVENTS_QUEUE_URL     = var.events_queue_url
    JOBS_QUEUE_URL       = var.jobs_queue_url
    WEB_DIST_DIR         = "web" # built React app inside the bundle
  }

  # Enhanced health: publish EnvironmentHealth as a CloudWatch metric (for the
  # alarm/dashboard) and don't count 4xx as unhealthy (401 on an expired
  # session is normal behaviour, not an outage).
  health_config = jsonencode({
    Version = 1
    CloudWatchMetrics = {
      # EnvironmentHealth is always published with enhanced health; only extra metrics go here.
      Environment = { ApplicationRequests5xx = 60, ApplicationRequestsTotal = 60 }
      Instance    = {}
    }
    Rules = { Environment = { Application = { ApplicationRequests4xx = { Enabled = false } } } }
  })

  eb_settings = [
    # Network placement: instances private, ALB public.
    { ns = "aws:ec2:vpc", name = "VPCId", value = var.vpc_id },
    { ns = "aws:ec2:vpc", name = "Subnets", value = join(",", var.app_subnet_ids) },
    { ns = "aws:ec2:vpc", name = "ELBSubnets", value = join(",", var.public_subnet_ids) },
    { ns = "aws:ec2:vpc", name = "ELBScheme", value = "public" },
    { ns = "aws:ec2:vpc", name = "AssociatePublicIpAddress", value = "false" },

    { ns = "aws:elasticbeanstalk:environment", name = "EnvironmentType", value = "LoadBalanced" },
    { ns = "aws:elasticbeanstalk:environment", name = "LoadBalancerType", value = "application" },
    { ns = "aws:elasticbeanstalk:environment", name = "ServiceRole", value = aws_iam_role.service.arn },

    # Use OUR security groups (CloudFront-only ALB, ALB-only instances).
    { ns = "aws:elbv2:loadbalancer", name = "SecurityGroups", value = var.alb_security_group_id },
    { ns = "aws:elbv2:loadbalancer", name = "ManagedSecurityGroup", value = var.alb_security_group_id },
    { ns = "aws:autoscaling:launchconfiguration", name = "SecurityGroups", value = var.app_security_group_id },
    { ns = "aws:autoscaling:launchconfiguration", name = "DisableDefaultEC2SecurityGroup", value = "true" },
    { ns = "aws:autoscaling:launchconfiguration", name = "IamInstanceProfile", value = aws_iam_instance_profile.instance.name },
    # IMDSv2 only: blocks SSRF-style theft of the instance role credentials.
    { ns = "aws:autoscaling:launchconfiguration", name = "DisableIMDSv1", value = "true" },
    { ns = "aws:autoscaling:launchconfiguration", name = "RootVolumeType", value = "gp3" },

    { ns = "aws:ec2:instances", name = "InstanceTypes", value = var.instance_type },

    # Autoscaling across both AZs, on average CPU.
    { ns = "aws:autoscaling:asg", name = "MinSize", value = tostring(var.min_size) },
    { ns = "aws:autoscaling:asg", name = "MaxSize", value = tostring(var.max_size) },
    { ns = "aws:autoscaling:asg", name = "Availability Zones", value = "Any 2" },
    { ns = "aws:autoscaling:trigger", name = "MeasureName", value = "CPUUtilization" },
    { ns = "aws:autoscaling:trigger", name = "Statistic", value = "Average" },
    { ns = "aws:autoscaling:trigger", name = "Unit", value = "Percent" },
    { ns = "aws:autoscaling:trigger", name = "UpperThreshold", value = "70" },
    { ns = "aws:autoscaling:trigger", name = "LowerThreshold", value = "20" },

    # Zero-downtime deploys: launch one extra instance first, then replace in batches of 1.
    { ns = "aws:elasticbeanstalk:command", name = "DeploymentPolicy", value = "RollingWithAdditionalBatch" },
    { ns = "aws:elasticbeanstalk:command", name = "BatchSizeType", value = "Fixed" },
    { ns = "aws:elasticbeanstalk:command", name = "BatchSize", value = "1" },
    { ns = "aws:autoscaling:updatepolicy:rollingupdate", name = "RollingUpdateEnabled", value = "true" },
    { ns = "aws:autoscaling:updatepolicy:rollingupdate", name = "RollingUpdateType", value = "Health" },

    # ALB target health check: /health/ready also checks the DB connection.
    { ns = "aws:elasticbeanstalk:environment:process:default", name = "HealthCheckPath", value = "/health/ready" },
    { ns = "aws:elasticbeanstalk:environment:process:default", name = "MatcherHTTPCode", value = "200" },
    { ns = "aws:elasticbeanstalk:environment:process:default", name = "HealthCheckInterval", value = "15" },
    { ns = "aws:elasticbeanstalk:environment:process:default", name = "HealthyThresholdCount", value = "2" },
    { ns = "aws:elasticbeanstalk:environment:process:default", name = "UnhealthyThresholdCount", value = "5" },

    { ns = "aws:elasticbeanstalk:healthreporting:system", name = "SystemType", value = "enhanced" },
    { ns = "aws:elasticbeanstalk:healthreporting:system", name = "ConfigDocument", value = local.health_config },

    # Logs to CloudWatch.
    { ns = "aws:elasticbeanstalk:cloudwatch:logs", name = "StreamLogs", value = "true" },
    { ns = "aws:elasticbeanstalk:cloudwatch:logs", name = "DeleteOnTerminate", value = "true" },
    { ns = "aws:elasticbeanstalk:cloudwatch:logs", name = "RetentionInDays", value = tostring(var.log_retention_days) },
    { ns = "aws:elasticbeanstalk:cloudwatch:logs:health", name = "HealthStreamingEnabled", value = "true" },
    { ns = "aws:elasticbeanstalk:cloudwatch:logs:health", name = "DeleteOnTerminate", value = "true" },
    { ns = "aws:elasticbeanstalk:cloudwatch:logs:health", name = "RetentionInDays", value = tostring(var.log_retention_days) },

    # Managed platform (OS/Node) minor updates in a weekly window.
    { ns = "aws:elasticbeanstalk:managedactions", name = "ManagedActionsEnabled", value = "true" },
    { ns = "aws:elasticbeanstalk:managedactions", name = "PreferredStartTime", value = "Sun:21:00" },
    { ns = "aws:elasticbeanstalk:managedactions:platformupdate", name = "UpdateLevel", value = "minor" },
  ]
}

resource "aws_elastic_beanstalk_environment" "this" {
  name                = var.name
  application         = aws_elastic_beanstalk_application.this.name
  cname_prefix        = var.cname_prefix
  solution_stack_name = data.aws_elastic_beanstalk_solution_stack.node.name
  tier                = "WebServer"
  # Without a version, EB first runs its sample app; the real bundle is
  # deployed by CI/CD (or the deploy script) as an application version.

  dynamic "setting" {
    for_each = local.eb_settings
    content {
      namespace = setting.value.ns
      name      = setting.value.name
      value     = setting.value.value
    }
  }

  dynamic "setting" {
    for_each = local.app_env
    content {
      namespace = "aws:elasticbeanstalk:application:environment"
      name      = setting.key
      value     = setting.value
    }
  }

  lifecycle {
    # Deploys (CI/CD) and managed platform updates change these outside
    # Terraform; that's intended, so don't fight them.
    ignore_changes = [version_label, solution_stack_name]
  }

  depends_on = [
    aws_iam_role_policy.app,
    aws_iam_role_policy_attachment.instance_webtier,
    aws_iam_role_policy_attachment.instance_ssm,
    aws_iam_role_policy_attachment.service_health,
  ]
}

# --- CloudFront (HTTPS front door) --------------------------------------------------------

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

# Forward cookies, query strings and headers (except Host, so the ALB/EB sees
# its own hostname).
data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

resource "aws_cloudfront_distribution" "this" {
  enabled         = true
  comment         = "${var.name} BorrowBox"
  price_class     = var.cloudfront_price_class
  http_version    = "http2and3"
  is_ipv6_enabled = true

  origin {
    origin_id = "eb-alb"
    # Known in advance thanks to the fixed cname_prefix: avoids a dependency
    # cycle (the EB environment needs this distribution's URL as WEB_APP_URL).
    domain_name = local.eb_cname

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only" # no certificate on the ALB; traffic stays on AWS's backbone
      origin_ssl_protocols   = ["TLSv1.2"]
      origin_read_timeout    = 30
    }

    custom_header {
      name  = "X-Origin-Verify"
      value = random_password.origin_verify.result
    }
  }

  # Everything dynamic (API, index.html): never cached.
  default_cache_behavior {
    target_origin_id         = "eb-alb"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
    compress                 = true
  }

  # Vite's hashed JS/CSS files never change under the same name: cache at the edge.
  ordered_cache_behavior {
    path_pattern           = "/assets/*"
    target_origin_id       = "eb-alb"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
    compress               = true
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # Free *.cloudfront.net certificate. (A custom domain would use an ACM
  # certificate from us-east-1 and minimum_protocol_version = TLSv1.2_2021.)
  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = { Name = "${var.name}-cdn" }
}
