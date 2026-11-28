variable "name" {
  description = "Name prefix for every resource, e.g. borrowbox-dev."
  type        = string
}

variable "vpc_cidr" {
  description = "CIDR block of the VPC. A /16 leaves room for many /24 subnets."
  type        = string
  default     = "10.20.0.0/16"

  validation {
    condition     = can(cidrnetmask(var.vpc_cidr))
    error_message = "vpc_cidr must be a valid IPv4 CIDR block."
  }
}

variable "azs" {
  description = "Exactly two Availability Zones. Every tier gets one subnet in each."
  type        = list(string)

  validation {
    condition     = length(var.azs) == 2
    error_message = "This design uses exactly two Availability Zones."
  }
}

variable "app_port" {
  description = "Port the ALB forwards to on the instances (nginx on the EB Node.js platform)."
  type        = number
  default     = 80
}

variable "db_port" {
  description = "PostgreSQL port."
  type        = number
  default     = 5432
}

variable "enable_flow_logs" {
  description = "Send REJECTed VPC traffic to CloudWatch Logs (security evidence, very low cost)."
  type        = bool
  default     = true
}

variable "log_retention_days" {
  description = "Retention for the flow log group."
  type        = number
  default     = 7
}
