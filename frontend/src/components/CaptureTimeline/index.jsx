import { Box, Button, Card, CardContent, Chip, Stack, Typography } from "@mui/material";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";

export const ANALYSIS_STATUS = {
  queued: { label: "En cola de análisis", color: "default", dot: "grey.500" },
  processing: { label: "Analizando captura", color: "info", dot: "info.main" },
  retrying: { label: "Reintentando análisis", color: "warning", dot: "warning.main" },
  no_alerts_detected: { label: "Sin alertas detectadas", color: "success", dot: "success.main" },
  needs_review: { label: "Requiere revisión médica", color: "warning", dot: "warning.main" },
  analysis_failed: { label: "No se pudo analizar", color: "error", dot: "error.main" },
  reviewed: { label: "Revisada por el médico", color: "success", dot: "success.main" },
};

export const getAnalysisStatus = (status) => (
  ANALYSIS_STATUS[status] || { label: "Sin analizar", color: "default", dot: "grey.500" }
);

export const formatDateTime = (value) => {
  if (!value) return "Fecha no disponible";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Fecha no disponible";
  return date.toLocaleString();
};

const formatSize = (bytes) => {
  const size = Number(bytes || 0);
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
};

function CaptureTimeline({
  captures = [],
  onSelect,
  actionLabel = "Ver detalle",
  emptyMessage = "Todavía no hay capturas registradas.",
  maxHeight,
}) {
  if (!captures.length) {
    return (
      <Typography variant="body2" color="text.secondary">
        {emptyMessage}
      </Typography>
    );
  }

  return (
    <Box
      sx={{
        position: "relative",
        maxHeight: maxHeight || "none",
        overflowY: maxHeight ? "auto" : "visible",
        pr: maxHeight ? 1 : 0,
      }}
    >
      {captures.map((capture, index) => {
        const status = getAnalysisStatus(capture.analysis_status);
        const isLast = index === captures.length - 1;
        const size = formatSize(capture.size_bytes);

        return (
          <Box
            key={capture.gridfs_id}
            sx={{
              position: "relative",
              pl: { xs: 3.5, sm: 4.5 },
              pb: isLast ? 0 : 2.5,
            }}
          >
            <Box
              aria-hidden
              sx={{
                position: "absolute",
                left: { xs: 9, sm: 13 },
                top: 18,
                bottom: isLast ? "auto" : -12,
                width: 2,
                bgcolor: "divider",
              }}
            />
            <Box
              aria-hidden
              sx={{
                position: "absolute",
                left: { xs: 4, sm: 8 },
                top: 16,
                width: 12,
                height: 12,
                borderRadius: "50%",
                bgcolor: status.dot,
                boxShadow: 1,
              }}
            />

            <Card variant="outlined" sx={{ borderRadius: 2 }}>
              <CardContent sx={{ p: { xs: 1.5, sm: 2 }, "&:last-child": { pb: { xs: 1.5, sm: 2 } } }}>
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={0.5}
                  justifyContent="space-between"
                  alignItems={{ xs: "flex-start", sm: "center" }}
                >
                  <Typography variant="subtitle2" fontWeight={700}>
                    {formatDateTime(capture.uploaded_at)}
                  </Typography>
                  <Chip size="small" color={status.color} label={status.label} />
                </Stack>

                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 0.5, overflowWrap: "anywhere" }}
                >
                  {capture.original_filename || "Captura sin nombre"}
                  {size ? ` · ${size}` : ""}
                </Typography>

                {capture.notes && (
                  <Typography
                    variant="body2"
                    sx={{
                      mt: 1,
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {capture.notes}
                  </Typography>
                )}

                <Button
                  size="small"
                  variant="text"
                  startIcon={<ImageOutlinedIcon />}
                  onClick={() => onSelect?.(capture)}
                  sx={{ mt: 1, ml: -0.5 }}
                >
                  {actionLabel}
                </Button>
              </CardContent>
            </Card>
          </Box>
        );
      })}
    </Box>
  );
}

export default CaptureTimeline;
