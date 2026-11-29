# ---------------------------------------------------------------------------
# CI/CD: GitHub Actions deploys with OpenID Connect, no stored AWS keys.
#
#  1. The workflow asks GitHub for a signed JWT (id-token: write permission).
#     Its claims say which repo, branch and workflow is running.
#  2. It calls sts:AssumeRoleWithWebIdentity with that token.
#  3. AWS checks the signature against the registered OIDC provider and the
#     role's trust policy conditions (audience + exact repo/branch subject).
#  4. STS returns credentials valid for 1 hour. Nothing long-lived exists to leak.
# ---------------------------------------------------------------------------

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  region     = data.aws_region.current.region
  issuer     = "token.actions.githubusercontent.com"
  # EB stores bundles/templates in this account-wide bucket.
  eb_bucket_arn = "arn:aws:s3:::elasticbeanstalk-${local.region}-${local.account_id}"
  # Exactly one trusted subject: this repo's deploy branch (IDs pin the identity
  # even if the repo is deleted and a new one is created with the same name).
  oidc_subject = "${coalesce(var.github_subject_prefix, "repo:${var.github_repository}")}:ref:refs/heads/${var.github_branch}"
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_oidc_provider ? 1 : 0
  url            = "https://${local.issuer}"
  client_id_list = ["sts.amazonaws.com"]
  # No thumbprint needed: AWS validates GitHub's certificate chain itself.
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_oidc_provider ? 0 : 1
  url   = "https://${local.issuer}"
}

locals {
  oidc_provider_arn = var.create_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.oidc_provider_arn]
    }
    # Token must be minted for AWS STS...
    condition {
      test     = "StringEquals"
      variable = "${local.issuer}:aud"
      values   = ["sts.amazonaws.com"]
    }
    # ...and come from THIS repository's main branch. Forks, pull requests and
    # other branches produce a different "sub" and are refused.
    condition {
      test     = "StringEquals"
      variable = "${local.issuer}:sub"
      values   = [local.oidc_subject]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "${var.name}-github-deploy"
  description          = "Assumed by GitHub Actions (OIDC) to deploy BorrowBox to Elastic Beanstalk"
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  max_session_duration = 3600
}

# --- Artifacts bucket (deployment bundles) -----------------------------------------

resource "aws_s3_bucket" "artifacts" {
  bucket        = "${var.name}-artifacts-${local.account_id}-${local.region}"
  force_destroy = true # only build outputs live here
}

resource "aws_s3_bucket_public_access_block" "artifacts" {
  bucket                  = aws_s3_bucket.artifacts.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id
  rule {
    id     = "expire-old-bundles"
    status = "Enabled"
    filter {}
    expiration {
      days = var.artifact_retention_days
    }
  }
}

data "aws_iam_policy_document" "artifacts_tls" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.artifacts.arn, "${aws_s3_bucket.artifacts.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "artifacts" {
  bucket     = aws_s3_bucket.artifacts.id
  policy     = data.aws_iam_policy_document.artifacts_tls.json
  depends_on = [aws_s3_bucket_public_access_block.artifacts]
}

# --- Deploy permissions ------------------------------------------------------------------
#
# Uploading a bundle and calling UpdateEnvironment is not enough on its own:
# Elastic Beanstalk performs the rolling deployment *with the caller's
# credentials* (it updates its CloudFormation stack, the Auto Scaling group
# and target registrations). So the role needs those actions too, but scoped
# to EB-owned resources (awseb-* stacks, the EB bucket) where AWS supports it.

data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "UploadBundles"
    actions   = ["s3:PutObject", "s3:GetObject"]
    resources = ["${aws_s3_bucket.artifacts.arn}/*"]
  }

  statement {
    sid       = "ListArtifacts"
    actions   = ["s3:ListBucket", "s3:GetBucketLocation"]
    resources = [aws_s3_bucket.artifacts.arn]
  }

  statement {
    sid = "DeployToOurEnvironment"
    actions = [
      "elasticbeanstalk:CreateApplicationVersion",
      "elasticbeanstalk:UpdateEnvironment",
    ]
    resources = [
      "arn:aws:elasticbeanstalk:${local.region}:${local.account_id}:application/${var.eb_application_name}",
      "arn:aws:elasticbeanstalk:${local.region}:${local.account_id}:applicationversion/${var.eb_application_name}/*",
      "arn:aws:elasticbeanstalk:${local.region}:${local.account_id}:environment/${var.eb_application_name}/${var.eb_environment_name}",
      "arn:aws:elasticbeanstalk:${local.region}::platform/*",
      "arn:aws:elasticbeanstalk:${local.region}::solutionstack/*",
    ]
  }

  statement {
    sid = "ReadDeploymentStatus"
    actions = [
      "elasticbeanstalk:DescribeApplicationVersions",
      "elasticbeanstalk:DescribeEnvironments",
      "elasticbeanstalk:DescribeEnvironmentHealth",
      "elasticbeanstalk:DescribeEnvironmentResources",
      "elasticbeanstalk:DescribeEvents",
      "elasticbeanstalk:DescribeInstancesHealth",
      "elasticbeanstalk:DescribeConfigurationSettings",
      "elasticbeanstalk:ListTagsForResource",
    ]
    resources = ["*"] # Describe* calls don't support resource-level permissions
  }

  # EB's own account bucket (elasticbeanstalk-<region>-<account>): during a
  # deployment EB copies the bundle into it and deletes/rewrites its runtime
  # metadata under resources/environments/<env-id>/ with the CALLER's credentials.
  statement {
    sid = "EbServiceBucket"
    actions = [
      "s3:CreateBucket", "s3:ListBucket", "s3:GetBucketLocation", "s3:GetBucketPolicy", "s3:PutBucketPolicy",
      "s3:GetObject", "s3:GetObjectAcl", "s3:PutObject", "s3:PutObjectAcl", "s3:DeleteObject", "s3:GetObjectVersion",
    ]
    resources = [local.eb_bucket_arn, "${local.eb_bucket_arn}/*"]
  }

  # UpdateEnvironment makes EB call cloudformation:UpdateStack with a template
  # stored in an AWS-owned bucket (elasticbeanstalk-env-resources-<region> /
  # platform assets). CloudFormation fetches it with the CALLER's credentials,
  # otherwise "S3 error: Access Denied". Read-only.
  statement {
    sid       = "ReadEbTemplatesAndPlatformAssets"
    actions   = ["s3:GetObject", "s3:GetObjectVersion", "s3:ListBucket", "s3:GetBucketLocation"]
    resources = ["arn:aws:s3:::elasticbeanstalk-*", "arn:aws:s3:::elasticbeanstalk-*/*"]
  }

  # EB (re)creates the environment's CloudWatch log groups on each deployment.
  statement {
    sid = "EbEnvironmentLogGroups"
    actions = [
      "logs:CreateLogGroup", "logs:PutRetentionPolicy", "logs:DeleteRetentionPolicy",
      "logs:TagResource", "logs:TagLogGroup", "logs:DescribeLogGroups",
    ]
    resources = [
      "arn:aws:logs:${local.region}:${local.account_id}:log-group:/aws/elasticbeanstalk/${var.eb_environment_name}/*",
      "arn:aws:logs:${local.region}:${local.account_id}:log-group:/aws/elasticbeanstalk/${var.eb_environment_name}/*:*",
    ]
  }

  statement {
    sid = "EbManagedStack"
    actions = [
      "cloudformation:DescribeStacks",
      "cloudformation:DescribeStackEvents",
      "cloudformation:DescribeStackResource",
      "cloudformation:DescribeStackResources",
      "cloudformation:GetTemplate",
      "cloudformation:ListStackResources",
      "cloudformation:UpdateStack",
      "cloudformation:CancelUpdateStack",
    ]
    resources = ["arn:aws:cloudformation:${local.region}:${local.account_id}:stack/awseb-*"]
  }

  statement {
    sid = "EbRollingDeployment"
    actions = [
      "autoscaling:Describe*",
      "autoscaling:SuspendProcesses",
      "autoscaling:ResumeProcesses",
      "autoscaling:UpdateAutoScalingGroup",
      "autoscaling:SetDesiredCapacity",
      "autoscaling:TerminateInstanceInAutoScalingGroup",
      "autoscaling:CreateOrUpdateTags",
      "ec2:Describe*",
      "ec2:CreateLaunchTemplateVersion",
      "ec2:RunInstances",
      "ec2:CreateTags",
      "elasticloadbalancing:Describe*",
      "elasticloadbalancing:RegisterTargets",
      "elasticloadbalancing:DeregisterTargets",
      "cloudwatch:DescribeAlarms",
      "cloudwatch:PutMetricAlarm",
      "cloudwatch:DeleteAlarms",
      "autoscaling:DetachInstances",
      "autoscaling:AttachInstances",
      "ec2:TerminateInstances",
      "logs:DescribeLogGroups",
    ]
    resources = ["*"]
  }

  # RunInstances with the EB launch template passes the instance role.
  statement {
    sid       = "PassOnlyTheInstanceRole"
    actions   = ["iam:PassRole"]
    resources = ["arn:aws:iam::${local.account_id}:role/${var.name}-eb-*"]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ec2.amazonaws.com", "elasticbeanstalk.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "deploy-elastic-beanstalk"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}
