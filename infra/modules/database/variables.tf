variable "name" {
  description = "Name prefix, e.g. borrowbox-dev."
  type        = string
}

variable "subnet_ids" {
  description = "Private DB subnets, one per AZ (primary and standby land in different ones)."
  type        = list(string)
}

variable "security_group_id" {
  description = "Security group that only admits PostgreSQL from the app instances."
  type        = string
}

variable "engine_version" {
  description = "PostgreSQL major version. RDS picks the latest minor and auto-upgrades minors."
  type        = string
  default     = "17"
}

variable "instance_class" {
  description = "Smallest Graviton class that supports Multi-AZ."
  type        = string
  default     = "db.t4g.micro"
}

variable "multi_az" {
  description = "Synchronous standby in the second AZ with automatic failover."
  type        = bool
  default     = true
}

variable "allocated_storage" {
  description = "Initial storage in GiB (gp3 minimum is 20)."
  type        = number
  default     = 20
}

variable "max_allocated_storage" {
  description = "Storage autoscaling ceiling in GiB."
  type        = number
  default     = 50
}

variable "db_name" {
  description = "Initial database name."
  type        = string
  default     = "borrowbox"
}

variable "master_username" {
  description = "Master username (not a secret by itself; stored in the secret too)."
  type        = string
  default     = "borrowbox_admin"
}

variable "password_version" {
  description = "Bump this number to generate and set a NEW master password on the next apply."
  type        = number
  default     = 1
}

variable "backup_retention_days" {
  description = "Automated backup retention (1 keeps point-in-time recovery cheap)."
  type        = number
  default     = 1
}

variable "deletion_protection" {
  description = "Block deletion of the instance. Off in dev so destroy works."
  type        = bool
  default     = false
}

variable "skip_final_snapshot" {
  description = "Skip the snapshot on deletion. True in dev; leftover snapshots cost money."
  type        = bool
  default     = true
}

variable "secret_recovery_window_days" {
  description = "Days a deleted secret can be restored. 0 = delete immediately (lets dev be recreated with the same name)."
  type        = number
  default     = 0
}
