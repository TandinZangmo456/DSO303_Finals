locals {
  name = "${var.project}-${var.environment}" # borrowbox-dev
}

module "network" {
  source = "../../modules/network"

  name               = local.name
  vpc_cidr           = var.vpc_cidr
  azs                = var.azs
  log_retention_days = var.log_retention_days
}

module "database" {
  source = "../../modules/database"

  name              = local.name
  subnet_ids        = module.network.db_subnet_ids
  security_group_id = module.network.db_security_group_id
  instance_class    = var.db_instance_class
  multi_az          = var.db_multi_az
  password_version  = var.db_password_version
}

module "storage" {
  source = "../../modules/storage"

  name = local.name
}

module "messaging" {
  source = "../../modules/messaging"

  name               = local.name
  sender_email       = var.ses_sender_email
  recipient_emails   = var.ses_recipient_emails
  web_app_url        = module.compute.app_url
  lambda_source_dir  = "${path.root}/../../lambda/notify"
  log_retention_days = 14
}

module "compute" {
  source = "../../modules/compute"

  name         = local.name
  cname_prefix = var.eb_cname_prefix

  vpc_id                = module.network.vpc_id
  app_subnet_ids        = module.network.app_subnet_ids
  public_subnet_ids     = module.network.public_subnet_ids
  alb_security_group_id = module.network.alb_security_group_id
  app_security_group_id = module.network.app_security_group_id

  instance_type      = var.eb_instance_type
  min_size           = var.eb_min_size
  max_size           = var.eb_max_size
  log_retention_days = var.log_retention_days

  db_host       = module.database.address
  db_port       = module.database.port
  db_name       = module.database.db_name
  db_secret_arn = module.database.secret_arn

  photos_bucket_name = module.storage.bucket_name
  photos_bucket_arn  = module.storage.bucket_arn

  events_queue_url = module.messaging.events_queue_url
  events_queue_arn = module.messaging.events_queue_arn
  jobs_queue_url   = module.messaging.jobs_queue_url
  jobs_queue_arn   = module.messaging.jobs_queue_arn

  sender_email         = var.ses_sender_email
  allowed_email_domain = var.allowed_email_domain
}

module "monitoring" {
  source = "../../modules/monitoring"

  name                 = local.name
  alarm_email          = var.alarm_email
  eb_environment_name  = module.compute.eb_environment_name
  load_balancer_arns   = module.compute.load_balancer_arns
  db_instance_id       = module.database.instance_id
  events_queue_name    = module.messaging.events_queue_name
  events_dlq_name      = module.messaging.events_dlq_name
  jobs_dlq_name        = module.messaging.jobs_dlq_name
  lambda_function_name = module.messaging.lambda_function_name
  monthly_budget_usd   = var.monthly_budget_usd
}

module "cicd" {
  source = "../../modules/cicd"

  name              = local.name
  github_repository = var.github_repository
  github_branch     = var.github_branch
  # Repo uses GitHub's immutable OIDC subjects (owner/repo numeric IDs, not secret).
  github_subject_prefix = "repo:TandinZangmo456@141105423/DSO303_Finals@1475957380"
  eb_application_name   = module.compute.eb_application_name
  eb_environment_name   = module.compute.eb_environment_name
}
