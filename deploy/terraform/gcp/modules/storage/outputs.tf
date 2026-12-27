output "bucket_names" {
  description = "List of bucket names"
  value       = [for bucket in google_storage_bucket.this : bucket.name]
}

output "bucket_urls" {
  description = "Map of bucket name to URL"
  value = {
    for bucket in google_storage_bucket.this :
    bucket.name => bucket.url
  }
}
