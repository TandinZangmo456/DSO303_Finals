# ---------------------------------------------------------------------------
# Database: standalone RDS PostgreSQL, Multi-AZ, private, TLS-only.
#
# Standalone (not created by Elastic Beanstalk) so the data's lifecycle is
# independent of the app environment: rebuilding or deleting the EB
# environment can never delete the database.
# ---------------------------------------------------------------------------

resource "aws_db_subnet_group" "this" {
  name        = "${var.name}-db"
  description = "Private DB subnets in two AZs"
  subnet_ids  = var.subnet_ids
  tags        = { Name = "${var.name}-db-subnets" }
}

resource "aws_db_parameter_group" "this" {
  name        = "${var.name}-pg${split(".", var.engine_version)[0]}"
  family      = "postgres${split(".", var.engine_version)[0]}"
  description = "BorrowBox PostgreSQL settings"

  # Refuse unencrypted client connections (the app connects with sslmode=require).
  parameter {
    name         = "rds.force_ssl"
    value        = "1"
    apply_method = "pending-reboot" # how RDS records it; avoids a perpetual diff
    # (PostgreSQL 17 parameter groups already default to force_ssl=1, so it is in effect)
  }

  # Log statements slower than 1s to CloudWatch: cheap performance insight.
  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }
}

# --- Master password: generated, never stored in Terraform state --------------
#
# `ephemeral` resources exist only while Terraform runs; their values are never
# written to the plan or state file. They can only flow into *write-only*
# arguments (`*_wo`), which the provider sends to AWS and then forgets.
# Terraform can't see the value later, so it can't detect drift; instead we
# bump `password_version` to deliberately rotate it.

ephemeral "random_password" "master" {
  length = 32
  # RDS forbids / @ " and space in master passwords; keep it URL-safe too so
  # the app can embed it in a connection string without escaping surprises.
  special          = true
  override_special = "-_.~"
}

resource "aws_secretsmanager_secret" "db" {
  name                    = "${var.name}/db-credentials"
  description             = "BorrowBox RDS master credentials (username/password). Read by the app at startup."
  recovery_window_in_days = var.secret_recovery_window_days
}

resource "aws_secretsmanager_secret_version" "db" {
  secret_id = aws_secretsmanager_secret.db.id
  secret_string_wo = jsonencode({
    username = var.master_username
    password = ephemeral.random_password.master.result
  })
  secret_string_wo_version = var.password_version
}

resource "aws_db_instance" "this" {
  identifier = "${var.name}-postgres"

  engine                     = "postgres"
  engine_version             = var.engine_version
  auto_minor_version_upgrade = true
  instance_class             = var.instance_class
  parameter_group_name       = aws_db_parameter_group.this.name

  db_name             = var.db_name
  username            = var.master_username
  password_wo         = ephemeral.random_password.master.result
  password_wo_version = var.password_version

  # High availability: a synchronous standby in the other AZ. On failure of
  # the primary (or its AZ), RDS flips the DNS name to the standby, typically
  # in 1-2 minutes. Same endpoint for the app; it just reconnects.
  multi_az = var.multi_az

  # Network isolation: private subnets, no public IP, single security group.
  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [var.security_group_id]
  publicly_accessible    = false
  port                   = 5432

  # Storage: gp3, encrypted at rest with the AWS-managed KMS key, autoscaling.
  storage_type          = "gp3"
  allocated_storage     = var.allocated_storage
  max_allocated_storage = var.max_allocated_storage
  storage_encrypted     = true

  backup_retention_period = var.backup_retention_days
  backup_window           = "19:00-19:30" # 01:00-01:30 Bhutan time
  maintenance_window      = "sun:20:00-sun:20:30"
  copy_tags_to_snapshot   = true

  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]

  deletion_protection       = var.deletion_protection
  skip_final_snapshot       = var.skip_final_snapshot
  final_snapshot_identifier = var.skip_final_snapshot ? null : "${var.name}-postgres-final"

  # Dev: apply changes now instead of waiting for the maintenance window.
  apply_immediately = true

  tags = { Name = "${var.name}-postgres" }
}
