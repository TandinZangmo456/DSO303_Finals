variable "name" {
  description = "Name prefix, e.g. borrowbox-dev."
  type        = string
}

variable "cname_prefix" {
  description = "Elastic Beanstalk CNAME prefix (<prefix>.<region>.elasticbeanstalk.com). Fixed so CloudFront can target it without a dependency cycle."
  type        = string
}

# --- network ---
variable "vpc_id" {
  description = "VPC ID."
  type        = string
}

variable "app_subnet_ids" {
  description = "Private subnets for the instances."
  type        = list(string)
}

variable "public_subnet_ids" {
  description = "Public subnets for the ALB."
  type        = list(string)
}

variable "alb_security_group_id" {
  description = "Security group for the EB-managed ALB."
  type        = string
}

variable "app_security_group_id" {
  description = "Security group for the instances."
  type        = string
}

# --- sizing ---
variable "solution_stack_regex" {
  description = "Regex selecting the newest matching EB platform version."
  type        = string
  default     = "^64bit Amazon Linux 2023 (.*) running Node.js 22$"
}

variable "instance_type" {
  description = "EC2 instance type (t3 family; x86 matches the CI build of native modules)."
  type        = string
  default     = "t3.micro"
}

variable "min_size" {
  description = "Minimum instances (2 = one per AZ for high availability)."
  type        = number
  default     = 2
}

variable "max_size" {
  description = "Maximum instances for scale-out."
  type        = number
  default     = 4
}

variable "log_retention_days" {
  description = "Retention of streamed EB logs."
  type        = number
  default     = 7
}

# --- integrations ---
variable "db_host" {
  description = "RDS endpoint address."
  type        = string
}

variable "db_port" {
  description = "RDS port."
  type        = number
}

variable "db_name" {
  description = "Database name."
  type        = string
}

variable "db_secret_arn" {
  description = "ARN of the DB credentials secret."
  type        = string
}

variable "photos_bucket_name" {
  description = "Photos bucket name."
  type        = string
}

variable "photos_bucket_arn" {
  description = "Photos bucket ARN."
  type        = string
}

variable "events_queue_url" {
  description = "events.fifo URL."
  type        = string
}

variable "events_queue_arn" {
  description = "events.fifo ARN."
  type        = string
}

variable "jobs_queue_url" {
  description = "Jobs queue URL."
  type        = string
}

variable "jobs_queue_arn" {
  description = "Jobs queue ARN."
  type        = string
}

variable "sender_email" {
  description = "Verified SES sender for account emails (verification, password reset)."
  type        = string
}

# --- app config ---
variable "allowed_email_domain" {
  description = "Only this email domain can sign up."
  type        = string
}

variable "app_timezone" {
  description = "IANA timezone defining 'today' for loans."
  type        = string
  default     = "Asia/Thimphu"
}

variable "app_secret_version" {
  description = "Bump to regenerate the app secret (JWT signing key + origin-verify token). Logs everyone out."
  type        = number
  default     = 1
}

variable "secret_recovery_window_days" {
  description = "0 in dev so the secret name can be reused immediately after destroy."
  type        = number
  default     = 0
}

variable "cloudfront_price_class" {
  description = "PriceClass_200 includes edge locations in India/Asia (closest to Bhutan)."
  type        = string
  default     = "PriceClass_200"
}
