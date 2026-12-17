{{/*
Names, labels, the image prefix and the NetworkPolicy come from the edu-sharing
Common Lib (edusharing_common_lib.*). What follows is only what the lib does
not know.
*/}}

{{- define "edusharing-mcp.claimName" -}}
{{- default (printf "%s-data" (include "edusharing_common_lib.names.name" .)) .Values.persistence.existingClaim -}}
{{- end -}}

{{/*
The variables that come from `config.existingSecret` and from nowhere else.
The ConfigMap refuses every one of them, so a credential cannot be put in values.
*/}}
{{- define "edusharing-mcp.secretKeys" -}}
SERVICE_USER SERVICE_PASSWORD AUTH_PRIVATE_KEY AUTH_PRIVATE_KEY_PREVIOUS METRICS_TOKEN
{{- end -}}

{{/* Variables the chart sets itself in configmap.yaml; `config` may not override them. */}}
{{- define "edusharing-mcp.fixedKeys" -}}
PORT INTERNAL_PORT AUTH_REGISTRY_PATH
{{- end -}}

{{/* Keys of `config` that are settings of the chart, not environment variables. */}}
{{- define "edusharing-mcp.chartSettings" -}}
existingSecret metrics
{{- end -}}

{{/* PromQL matcher for this service's series as the ServiceMonitor labels them (job = the Service's name). */}}
{{- define "edusharing-mcp.promSelector" -}}
namespace="{{ .Release.Namespace }}",job="{{ include "edusharing_common_lib.names.name" . }}"
{{- end -}}

{{/* `for:` (when set) and `labels:` of one alert rule, from config.metrics.rules.<rule>. */}}
{{- define "edusharing-mcp.ruleTail" -}}
{{- with .for -}}
for: {{ . }}
{{ end -}}
labels: {{ toYaml .labels | nindent 2 }}
{{- end -}}
