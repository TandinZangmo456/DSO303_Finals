variable "name" {
  description = "Name prefix, e.g. borrowbox-dev."
  type        = string
}

variable "force_destroy" {
  description = "Allow `terraform destroy` to delete the bucket even if it still holds photos. True only for dev."
  type        = bool
  default     = true
}
