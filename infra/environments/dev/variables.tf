# --- account / naming --------------------------------------------------------
variable "region" {
  description = "AWS region."
  type        = string
  default     = "eu-north-1"
}

variable "project" {
  description = "Project short name."
  type        = string
  default     = "borrowbox"
}

variable "environment" {
  description = "Environment name."
  type        = string
  default     = "dev"
}

# --- network --------------------------------------------------------------------
variable "vpc_cidr" {
  description = "VPC CIDR."
  type        = string
  default     = "10.20.0.0/16"
}

variable "azs" {
  description = "Two Availability Zones."
  type        = list(string)
  default     = ["eu-north-1a", "eu-north-1b"]
}

# --- database -------------------------------------------------------------------
variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_multi_az" {
  description = "RDS Multi-AZ standby."
  type        = bool
  default     = true
}

variable "db_password_version" {
  description = "Bump to rotate the DB master password on the next apply."
  type        = number
  default     = 1
}

# --- compute ------------------------------------------------------------------------
variable "eb_instance_type" {
  description = "EB instance type."
  type        = string
  default     = "t3.micro"
}

variable "eb_min_size" {
  description = "Min instances."
  type        = number
  default     = 2
}

variable "eb_max_size" {
  description = "Max instances."
  type        = number
  default     = 4
}

variable "eb_cname_prefix" {
  description = "Globally unique (per region) EB CNAME prefix. Check with: aws elasticbeanstalk check-dns-availability --cname-prefix <x>"
  type        = string
}

# --- app ----------------------------------------------------------------------------
variable "allowed_email_domain" {
  description = "Only this email domain may sign up."
  type        = string
  default     = "rub.edu.bt"
}

variable "ses_sender_email" {
  description = "SES From address (verified identity)."
  type        = string
}

variable "ses_recipient_emails" {
  description = "Extra addresses to verify while SES is in sandbox."
  type        = list(string)
  default     = []
}

variable "alarm_email" {
  description = "Receives CloudWatch alarms and budget alerts."
  type        = string
}

variable "monthly_budget_usd" {
  description = "Monthly cost budget for alerts."
  type        = number
  default     = 30
}

variable "log_retention_days" {
  description = "Default CloudWatch Logs retention."
  type        = number
  default     = 7
}

# --- CI/CD ----------------------------------------------------------------------------
variable "github_repository" {
  description = "owner/repo allowed to deploy."
  type        = string
  default     = "TandinZangmo456/DSO303_Finals"
}

variable "github_branch" {
  description = "Branch allowed to deploy."
  type        = string
  default     = "main"
}
