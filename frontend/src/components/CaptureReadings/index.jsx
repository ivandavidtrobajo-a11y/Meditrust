import { Grid, Paper, Typography } from "@mui/material";

export const READING_FIELDS = [
  { key: "systolic_bp", label: "Presión sistólica", unit: "mmHg" },
  { key: "diastolic_bp", label: "Presión diastólica", unit: "mmHg" },
  { key: "heart_rate", label: "Frecuencia cardíaca", unit: "lpm" },
  { key: "spo2", label: "Saturación de oxígeno", unit: "%" },
];

const hasValue = (value) => value !== null && value !== undefined && value !== "";

const displayValue = (value) => (hasValue(value) ? String(value) : "No detectado");

export const formatMeasurementTime = (value) => {
  if (!hasValue(value)) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  // La IA puede devolver solo la hora ("11:03"): new Date("11:03") es Invalid Date.
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleString();
};

function CaptureReadings({ readings, compact = false }) {
  if (!readings) return null;

  const hasAnyReading = READING_FIELDS.some(({ key }) => hasValue(readings[key]));

  return (
    <Grid container spacing={1.5}>
      {READING_FIELDS.map((field) => (
        <Grid item xs={6} sm={compact ? 3 : 6} key={field.key}>
          <Paper variant="outlined" sx={{ p: 1.5, height: "100%" }}>
            <Typography variant="caption" color="text.secondary" display="block">
              {field.label}
            </Typography>
            <Typography variant={compact ? "subtitle1" : "h6"} fontWeight={700}>
              {displayValue(readings[field.key])}
              {hasValue(readings[field.key]) ? ` ${field.unit}` : ""}
            </Typography>
          </Paper>
        </Grid>
      ))}

      {readings.measurement_time && (
        <Grid item xs={12}>
          <Typography variant="caption" color="text.secondary">
            Hora de medición: {formatMeasurementTime(readings.measurement_time)}
          </Typography>
        </Grid>
      )}

      {!hasAnyReading && (
        <Grid item xs={12}>
          <Typography variant="body2" color="text.secondary">
            No se detectaron mediciones en esta captura.
          </Typography>
        </Grid>
      )}
    </Grid>
  );
}

export default CaptureReadings;
