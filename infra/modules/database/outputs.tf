output "address" {
  description = "DNS name of the DB endpoint (follows the primary across a failover)."
  value       = aws_db_instance.this.address
}

output "port" {
  description = "PostgreSQL port."
  value       = aws_db_instance.this.port
}

output "db_name" {
  description = "Database name."
  value       = aws_db_instance.this.db_name
}

output "instance_id" {
  description = "RDS instance identifier (used by CloudWatch alarms)."
  value       = aws_db_instance.this.identifier
}

output "secret_arn" {
  description = "ARN of the credentials secret (the value itself is never output)."
  value       = aws_secretsmanager_secret.db.arn
}
