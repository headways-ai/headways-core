output "instance_connection_name" {
  description = "Connection name for Cloud SQL"
  value       = google_sql_database_instance.this.connection_name
}

output "primary_ip_address" {
  description = "Public IPv4 address if enabled"
  value       = google_sql_database_instance.this.public_ip_address
}

output "database_name" {
  description = "Default database name"
  value       = google_sql_database.default.name
}

output "database_user" {
  description = "Application user"
  value       = google_sql_user.app.name
}

output "database_password" {
  description = "Generated password"
  value       = random_password.db_user.result
  sensitive   = true
}
