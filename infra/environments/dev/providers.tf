terraform {
  required_version = ">= 1.11.0" # ephemeral resources + write-only arguments

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }
}

provider "aws" {
  region = var.region
  # Credentials from the environment: infra/scripts/tf.sh exports them from
  # the Rabten profile locally; in CI they would come from OIDC.

  # Applied to every taggable resource: cost allocation, ownership, cleanup.
  default_tags {
    tags = {
      Project     = "BorrowBox"
      Environment = var.environment
      ManagedBy   = "Terraform"
      Course      = "DSO303"
      Repository  = var.github_repository
    }
  }
}
