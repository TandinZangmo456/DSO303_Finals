variable "region" {
  description = "AWS region for the state bucket (same region as the workload)."
  type        = string
  default     = "eu-north-1"
}

variable "aws_profile" {
  description = "Named AWS CLI profile to use. Never root credentials."
  type        = string
  default     = "Rabten"
}

variable "project" {
  description = "Short project name used in resource names."
  type        = string
  default     = "borrowbox"
}
