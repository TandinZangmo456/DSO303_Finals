output "state_bucket" {
  description = "Name of the remote state bucket. Put it in environments/<env>/backend.tf."
  value       = aws_s3_bucket.state.bucket
}

output "state_bucket_arn" {
  description = "ARN of the remote state bucket."
  value       = aws_s3_bucket.state.arn
}
