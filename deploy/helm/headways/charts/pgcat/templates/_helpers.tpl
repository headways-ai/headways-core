{{- define "pgcat.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "pgcat.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := include "pgcat.name" . -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "pgcat.labels" -}}
app.kubernetes.io/name: {{ include "pgcat.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: pgcat
app.kubernetes.io/part-of: {{ .Values.partOf | default .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "pgcat.selectorLabels" -}}
app.kubernetes.io/name: {{ include "pgcat.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "pgcat.envSecretName" -}}
{{- if .Values.secrets.existingSecret -}}
{{- .Values.secrets.existingSecret -}}
{{- else if .Values.externalSecrets.secretName -}}
{{- .Values.externalSecrets.secretName -}}
{{- else -}}
{{- printf "%s-secrets" (include "pgcat.fullname" .) -}}
{{- end -}}
{{- end -}}

{{- define "pgcat.validateNetworkPolicyPeers" -}}
{{- range $peer := . }}
{{- if not (kindIs "map" $peer) }}
{{- fail "networkPolicy peers must be objects" }}
{{- end }}
{{- if hasKey $peer "ipBlock" }}
{{- if not (and (kindIs "map" $peer.ipBlock) $peer.ipBlock.cidr) }}
{{- fail "networkPolicy ipBlock peers require ipBlock.cidr" }}
{{- end }}
{{- else if not (or (hasKey $peer "namespaceSelector") (hasKey $peer "podSelector")) }}
{{- fail "networkPolicy peer must specify ipBlock, namespaceSelector, or podSelector" }}
{{- end }}
{{- end }}
{{- end -}}
