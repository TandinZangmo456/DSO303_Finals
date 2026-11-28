# ---------------------------------------------------------------------------
# Network: one VPC, three tiers x two AZs.
#
#   tier         CIDRs (default VPC 10.20.0.0/16)  route to internet     holds
#   public       10.20.0.0/24,  10.20.1.0/24       IGW (in and out)      ALB, NAT gateway
#   private-app  10.20.10.0/24, 10.20.11.0/24      NAT (out only)        EB instances
#   private-db   10.20.20.0/24, 10.20.21.0/24      none                  RDS primary + standby
#
# cidrsubnet(vpc, 8, n) carves the n-th /24 out of the /16.
# ---------------------------------------------------------------------------

locals {
  public_cidrs = [for i, _ in var.azs : cidrsubnet(var.vpc_cidr, 8, i)]
  app_cidrs    = [for i, _ in var.azs : cidrsubnet(var.vpc_cidr, 8, 10 + i)]
  db_cidrs     = [for i, _ in var.azs : cidrsubnet(var.vpc_cidr, 8, 20 + i)]
}

resource "aws_vpc" "this" {
  cidr_block = var.vpc_cidr
  # Both are required for RDS endpoints and VPC endpoints to resolve by DNS name.
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = "${var.name}-vpc" }
}

# Lock down the VPC's default security group (no rules at all) so nothing can
# accidentally be launched into a permissive group. CIS benchmark item.
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = "${var.name}-default-unused" }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = "${var.name}-igw" }
}

# --- Subnets ----------------------------------------------------------------

resource "aws_subnet" "public" {
  count             = length(var.azs)
  vpc_id            = aws_vpc.this.id
  cidr_block        = local.public_cidrs[count.index]
  availability_zone = var.azs[count.index]
  # Nothing we launch here needs a public IP automatically: the ALB and the
  # NAT get theirs explicitly. Keeping this false avoids surprise exposure.
  map_public_ip_on_launch = false

  tags = { Name = "${var.name}-public-${var.azs[count.index]}", Tier = "public" }
}

resource "aws_subnet" "app" {
  count             = length(var.azs)
  vpc_id            = aws_vpc.this.id
  cidr_block        = local.app_cidrs[count.index]
  availability_zone = var.azs[count.index]

  tags = { Name = "${var.name}-app-${var.azs[count.index]}", Tier = "private-app" }
}

resource "aws_subnet" "db" {
  count             = length(var.azs)
  vpc_id            = aws_vpc.this.id
  cidr_block        = local.db_cidrs[count.index]
  availability_zone = var.azs[count.index]

  tags = { Name = "${var.name}-db-${var.azs[count.index]}", Tier = "private-db" }
}

# --- NAT (single, cost-optimised) -------------------------------------------
# One NAT gateway in the first public subnet. Trade-off: if that AZ fails,
# instances in the other AZ lose *outbound* internet (AWS APIs via NAT), but
# inbound traffic and the database keep working. A NAT per AZ costs another
# ~$1.10/day; for a dev environment that isn't worth it. Documented limitation.

resource "aws_eip" "nat" {
  domain = "vpc"
  tags   = { Name = "${var.name}-nat-eip" }
}

resource "aws_nat_gateway" "this" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public[0].id
  tags          = { Name = "${var.name}-nat" }

  depends_on = [aws_internet_gateway.this]
}

# --- Route tables ------------------------------------------------------------

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = { Name = "${var.name}-public-rt" }
}

resource "aws_route_table_association" "public" {
  count          = length(var.azs)
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# Both app subnets share one table because there is one NAT.
resource "aws_route_table" "app" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.this.id
  }
  tags = { Name = "${var.name}-app-rt" }
}

resource "aws_route_table_association" "app" {
  count          = length(var.azs)
  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.app.id
}

# DB subnets: only the implicit "local" route. No path to or from the internet
# exists at the routing layer, independent of security groups.
resource "aws_route_table" "db" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = "${var.name}-db-rt" }
}

resource "aws_route_table_association" "db" {
  count          = length(var.azs)
  subnet_id      = aws_subnet.db[count.index].id
  route_table_id = aws_route_table.db.id
}

# --- S3 gateway endpoint ------------------------------------------------------
# Free. Adds a route for S3's prefix list to the app route table, so photo
# uploads/downloads and EB bundle downloads stay on the AWS network instead of
# going through the NAT (no NAT data-processing charge, no internet path).

data "aws_region" "current" {}

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${data.aws_region.current.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.app.id]
  tags              = { Name = "${var.name}-s3-endpoint" }
}

# --- Security groups ------------------------------------------------------------
# Chain of trust:  CloudFront -> ALB -> instances -> database.
# Each group admits traffic only from the group in front of it, by security
# group reference (not CIDR), so it keeps working as instances scale in/out.
# They live in this module so `database` and `compute` can both reference them
# without a circular dependency between those modules.

# CloudFront's origin-facing IP ranges, maintained by AWS.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "alb" {
  name        = "${var.name}-alb-sg"
  description = "ALB: HTTP only from CloudFront origin-facing ranges"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-alb-sg" }
}

resource "aws_vpc_security_group_ingress_rule" "alb_from_cloudfront" {
  security_group_id = aws_security_group.alb.id
  description       = "HTTP from CloudFront only (viewer HTTPS terminates at CloudFront)"
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
}

resource "aws_vpc_security_group_egress_rule" "alb_to_app" {
  security_group_id            = aws_security_group.alb.id
  description                  = "Forward to instances and run health checks"
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = var.app_port
  to_port                      = var.app_port
}

resource "aws_security_group" "app" {
  name        = "${var.name}-app-sg"
  description = "EB instances: traffic only from the ALB"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-app-sg" }
}

resource "aws_vpc_security_group_ingress_rule" "app_from_alb" {
  security_group_id            = aws_security_group.app.id
  description                  = "HTTP from the load balancer only"
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = var.app_port
  to_port                      = var.app_port
}

# Outbound: HTTPS for AWS APIs (SQS, Secrets Manager, SES, SSM, CloudWatch, S3)
# through the NAT/endpoint, and PostgreSQL to the DB group. Nothing else.
# (DNS to the VPC resolver and Amazon Time Sync are link-local and not
# filtered by security groups.)
resource "aws_vpc_security_group_egress_rule" "app_https" {
  security_group_id = aws_security_group.app.id
  description       = "HTTPS to AWS service APIs"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "app_to_db" {
  security_group_id            = aws_security_group.app.id
  description                  = "PostgreSQL to the database"
  referenced_security_group_id = aws_security_group.db.id
  ip_protocol                  = "tcp"
  from_port                    = var.db_port
  to_port                      = var.db_port
}

resource "aws_security_group" "db" {
  name        = "${var.name}-db-sg"
  description = "RDS: PostgreSQL only from the app instances"
  vpc_id      = aws_vpc.this.id
  # No egress rules: Terraform removes AWS's default allow-all egress, and the
  # database never needs to initiate connections.
  tags = { Name = "${var.name}-db-sg" }
}

resource "aws_vpc_security_group_ingress_rule" "db_from_app" {
  security_group_id            = aws_security_group.db.id
  description                  = "PostgreSQL from EB instances only"
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = var.db_port
  to_port                      = var.db_port
}

# --- VPC flow logs (REJECT only) -----------------------------------------------
# Records connection attempts the security groups/NACLs refused: evidence that
# the lock-down works, and useful when debugging "why can't X reach Y".

resource "aws_cloudwatch_log_group" "flow" {
  count             = var.enable_flow_logs ? 1 : 0
  name              = "/vpc/${var.name}/flow-logs"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "flow_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["vpc-flow-logs.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "flow" {
  count              = var.enable_flow_logs ? 1 : 0
  name               = "${var.name}-vpc-flow-logs"
  assume_role_policy = data.aws_iam_policy_document.flow_assume.json
}

data "aws_iam_policy_document" "flow_write" {
  count = var.enable_flow_logs ? 1 : 0
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"]
    resources = ["${aws_cloudwatch_log_group.flow[0].arn}:*"]
  }
}

resource "aws_iam_role_policy" "flow" {
  count  = var.enable_flow_logs ? 1 : 0
  name   = "write-flow-logs"
  role   = aws_iam_role.flow[0].id
  policy = data.aws_iam_policy_document.flow_write[0].json
}

resource "aws_flow_log" "this" {
  count           = var.enable_flow_logs ? 1 : 0
  vpc_id          = aws_vpc.this.id
  traffic_type    = "REJECT"
  log_destination = aws_cloudwatch_log_group.flow[0].arn
  iam_role_arn    = aws_iam_role.flow[0].arn
  tags            = { Name = "${var.name}-flow-logs" }
}
