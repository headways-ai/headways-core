{{- define "web.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "web.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := include "web.name" . -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "web.labels" -}}
app.kubernetes.io/name: {{ include "web.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: web
app.kubernetes.io/part-of: {{ .Values.partOf | default .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "web.selectorLabels" -}}
app.kubernetes.io/name: {{ include "web.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "web.image" -}}
{{- $repo := .Values.image.repository | default "" | toString | trim -}}
{{- $digest := .Values.image.digest | default "" | toString | trim -}}
{{- if not $repo -}}
{{- fail "image.repository is required" -}}
{{- end -}}
{{- if contains "@" $repo -}}
{{- fail "image.repository must not include a tag or digest; use image.digest" -}}
{{- end -}}
{{- if not $digest -}}
{{- fail "image.digest is required" -}}
{{- end -}}
{{- if not (regexMatch "^sha256:[0-9a-f]{64}$" $digest) -}}
{{- fail "image.digest must be an immutable sha256:<64 lowercase hex> digest" -}}
{{- end -}}
{{- printf "%s@%s" $repo $digest -}}
{{- end -}}

{{- define "web.appOrigin" -}}
{{- $raw := .Values.app.origin | default "" | toString | trim -}}
{{- if not $raw -}}
{{- fail "app.origin is required; supply the operator's external https origin" -}}
{{- end -}}
{{- if contains "\\" $raw -}}
{{- fail "app.origin must be an origin without a path, query, or fragment" -}}
{{- end -}}
{{- if or (contains "?" $raw) (contains "#" $raw) -}}
{{- fail "app.origin must be an origin without a path, query, or fragment" -}}
{{- end -}}
{{- $parsed := urlParse $raw -}}
{{- if or (hasKey $parsed "error") (ne (lower (default "" $parsed.scheme)) "https") (not $parsed.host) -}}
{{- fail "app.origin must be an absolute https origin" -}}
{{- end -}}
{{- if or $parsed.userinfo (contains "@" $raw) -}}
{{- fail "app.origin must not contain credentials" -}}
{{- end -}}
{{- if and (ne (default "" $parsed.path) "") (ne $parsed.path "/") -}}
{{- fail "app.origin must be an origin without a path, query, or fragment" -}}
{{- end -}}
{{- if or $parsed.query $parsed.fragment -}}
{{- fail "app.origin must be an origin without a path, query, or fragment" -}}
{{- end -}}
{{- $hostname := lower (default "" $parsed.hostname) -}}
{{- $host := lower $parsed.host -}}
{{- if or (contains "[" $host) (contains "]" $host) (contains "%" $host) -}}
{{- fail "app.origin host must be a canonical ASCII DNS name or dotted-decimal IPv4 address" -}}
{{- end -}}
{{- if not (regexMatch "^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$" $hostname) -}}
{{- fail "app.origin host must be a canonical ASCII DNS name or dotted-decimal IPv4 address" -}}
{{- end -}}
{{- if gt (len $hostname) 253 -}}
{{- fail "app.origin host must be a canonical ASCII DNS name or dotted-decimal IPv4 address" -}}
{{- end -}}
{{- $labels := splitList "." $hostname -}}
{{- range $label := $labels -}}
{{- if gt (len $label) 63 -}}
{{- fail "app.origin host must be a canonical ASCII DNS name or dotted-decimal IPv4 address" -}}
{{- end -}}
{{- if hasPrefix "xn--" $label -}}
{{- fail "app.origin host must use ASCII non-ACE DNS labels; xn-- ACE/IDN labels are not supported in this slice" -}}
{{- end -}}
{{- end -}}
{{- $last := last $labels -}}
{{- if or (regexMatch "^[0-9]+$" $last) (regexMatch "^0x[0-9a-f]+$" $last) -}}
{{- if not (eq (len $labels) 4) -}}
{{- fail "app.origin host uses an ambiguous numeric address; use a canonical dotted-decimal IPv4 address or DNS name" -}}
{{- end -}}
{{- range $octet := $labels -}}
{{- if not (regexMatch "^(0|[1-9][0-9]{0,2})$" $octet) -}}
{{- fail "app.origin host uses an ambiguous numeric address; use a canonical dotted-decimal IPv4 address or DNS name" -}}
{{- end -}}
{{- if gt (int $octet) 255 -}}
{{- fail "app.origin host uses an ambiguous numeric address; use a canonical dotted-decimal IPv4 address or DNS name" -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- $portSuffix := trimPrefix $hostname $host -}}
{{- if not (or (eq $portSuffix "") (regexMatch "^:[1-9][0-9]{0,4}$" $portSuffix)) -}}
{{- fail "app.origin must use a canonical port (1-65535, no leading zeros)" -}}
{{- end -}}
{{- $port := trimPrefix ":" $portSuffix -}}
{{- if and $port (or (lt (int $port) 1) (gt (int $port) 65535)) -}}
{{- fail "app.origin must use a canonical port (1-65535, no leading zeros)" -}}
{{- end -}}
{{- if eq $port "443" -}}
{{- $port = "" -}}
{{- end -}}
{{- if $port -}}
{{- printf "https://%s:%s" $hostname $port -}}
{{- else -}}
{{- printf "https://%s" $hostname -}}
{{- end -}}
{{- end -}}

{{- define "web.existingSecret" -}}
{{- $name := .Values.secrets.existingSecret | default "" | toString | trim -}}
{{- if not $name -}}
{{- fail "secrets.existingSecret is required; supply an existing Secret with BETTER_AUTH_SECRET and DATABASE_URL" -}}
{{- end -}}
{{- if or (gt (len $name) 253) (not (regexMatch "^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$" $name)) -}}
{{- fail "secrets.existingSecret must be a valid Kubernetes resource name" -}}
{{- end -}}
{{- $name -}}
{{- end -}}

{{- define "web.serviceAccountName" -}}
{{- if .Values.serviceAccount.name -}}
{{- .Values.serviceAccount.name -}}
{{- else if .Values.serviceAccount.create -}}
{{- include "web.fullname" . -}}
{{- else -}}
{{- fail "serviceAccount.name is required when serviceAccount.create is false" -}}
{{- end -}}
{{- end -}}

{{- define "web.validateConfigEnv" -}}
{{- range $key, $value := . -}}
{{- if has $key (list "APP_URL" "HOST" "PORT" "NODE_ENV") -}}
{{- fail (printf "config.env.%s is chart-owned and cannot be set" $key) -}}
{{- end -}}
{{- if has $key (list "BETTER_AUTH_SECRET" "DATABASE_URL") -}}
{{- fail (printf "config.env.%s must be supplied only through secrets.existingSecret" $key) -}}
{{- end -}}
{{- if regexMatch "(?i)(SECRET|PASSWORD|TOKEN|PRIVATE_KEY|API_KEY)$" $key -}}
{{- fail (printf "config.env.%s looks like a secret and must be supplied through secrets.existingSecret" $key) -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "web.validateNetworkPolicyPeers" -}}
{{- range $peer := . -}}
{{- if not (kindIs "map" $peer) -}}
{{- fail "networkPolicy ingressPeers must be objects" -}}
{{- end -}}
{{- if hasKey $peer "ipBlock" -}}
{{- if not (and (kindIs "map" $peer.ipBlock) $peer.ipBlock.cidr) -}}
{{- fail "networkPolicy ipBlock peers require ipBlock.cidr" -}}
{{- end -}}
{{- else if not (or (hasKey $peer "namespaceSelector") (hasKey $peer "podSelector")) -}}
{{- fail "networkPolicy ingressPeers must specify ipBlock, namespaceSelector, or podSelector" -}}
{{- end -}}
{{- end -}}
{{- end -}}
