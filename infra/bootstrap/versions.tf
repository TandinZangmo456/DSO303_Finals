terraform {
  required_version = ">= 1.11.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Deliberately LOCAL state: this root creates the bucket that every other
  # root stores its state in, so it can't use that bucket itself (chicken and
  # egg). Its state holds no secrets, just the bucket's identifiers.
}

provider "aws" {
  region  = var.region
  profile = var.aws_profile

  default_tags {
    tags = {
      Project     = "BorrowBox"
      Environment = "shared"
      ManagedBy   = "Terraform"
      Course      = "DSO303"
      Component   = "terraform-state"
    }
  }
}
