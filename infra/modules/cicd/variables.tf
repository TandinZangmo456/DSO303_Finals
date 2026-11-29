variable "name" {
  description = "Name prefix, e.g. borrowbox-dev."
  type        = string
}

variable "github_repository" {
  description = "owner/repo allowed to deploy, e.g. TandinZangmo456/DSO303_Finals (case-sensitive)."
  type        = string
}

variable "github_subject_prefix" {
  description = <<-EOT
    OIDC "sub" prefix GitHub uses for this repo. Repos with immutable subjects
    (GET /repos/{owner}/{repo}/actions/oidc/customization/sub -> use_immutable_subject)
    send "repo:<owner>@<owner_id>/<repo>@<repo_id>"; older repos send "repo:<owner>/<repo>".
    Null = legacy format built from github_repository.
  EOT
  type        = string
  default     = null
}

variable "github_branch" {
  description = "Only workflows running on this branch can assume the deploy role."
  type        = string
  default     = "main"
}

variable "create_oidc_provider" {
  description = "Create the account-wide GitHub OIDC provider. Set false if the account already has one."
  type        = bool
  default     = true
}

variable "eb_application_name" {
  description = "EB application the role may deploy to."
  type        = string
}

variable "eb_environment_name" {
  description = "EB environment the role may update."
  type        = string
}

variable "artifact_retention_days" {
  description = "Days to keep uploaded deployment bundles."
  type        = number
  default     = 30
}
