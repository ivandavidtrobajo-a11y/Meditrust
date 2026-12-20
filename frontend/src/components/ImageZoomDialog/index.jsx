import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import {
  Box, Button, Dialog, DialogContent, DialogTitle, IconButton, Slider, Stack, Typography,
} from "@mui/material";
import CloseOutlinedIcon from "@mui/icons-material/CloseOutlined";
import RestartAltOutlinedIcon from "@mui/icons-material/RestartAltOutlined";
import ZoomInOutlinedIcon from "@mui/icons-material/ZoomInOutlined";
import ZoomOutOutlinedIcon from "@mui/icons-material/ZoomOutOutlined";
import useMediaQuery from "@mui/material/useMediaQuery";

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 8;
const ZOOM_STEP = 0.5;

/**
 * Visor compartido para ampliar capturas con detalle.
 * Se usa tanto en el historial del médico como en el de la paciente.
 */
function ImageZoomDialog({ open, image, onClose, title = "Imagen original" }) {
  const isMobile = useMediaQuery("(max-width:600px)");
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (open) setZoom(1);
  }, [open, image?.url]);

  const clampZoom = (value) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
  const zoomIn = () => setZoom((value) => clampZoom(value + ZOOM_STEP));
  const zoomOut = () => setZoom((value) => clampZoom(value - ZOOM_STEP));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullScreen={isMobile}
      maxWidth="xl"
      fullWidth
      aria-labelledby="image-zoom-dialog-title"
      PaperProps={{
        sx: {
          bgcolor: "#111",
          color: "#fff",
          ...(!isMobile ? { width: "96vw", maxWidth: "1600px", maxHeight: "96vh" } : {}),
        },
      }}
    >
      <DialogTitle
        id="image-zoom-dialog-title"
        sx={{ display: "flex", flexDirection: "column", gap: 1, pr: 1 }}
      >
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, width: "100%" }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle1" fontWeight={700} noWrap sx={{ color: "#fff" }}>
              {image?.name || title}
            </Typography>
            <Typography variant="caption" sx={{ color: "rgba(255,255,255,0.7)" }}>
              Acerca hasta 8× y desplázate para leer los valores más pequeños.
            </Typography>
          </Box>
          <IconButton aria-label="Cerrar imagen ampliada" onClick={onClose} sx={{ color: "#fff" }}>
            <CloseOutlinedIcon />
          </IconButton>
        </Box>
        <Stack
          direction="row"
          alignItems="center"
          spacing={1}
          flexWrap="wrap"
          useFlexGap
          sx={{ width: "100%" }}
        >
          <IconButton
            aria-label="Alejar imagen"
            onClick={zoomOut}
            disabled={zoom <= ZOOM_MIN}
            sx={{ color: "#fff" }}
          >
            <ZoomOutOutlinedIcon />
          </IconButton>
          <Slider
            aria-label="Nivel de zoom"
            value={zoom}
            min={ZOOM_MIN}
            max={ZOOM_MAX}
            step={ZOOM_STEP}
            onChange={(event, value) => setZoom(value)}
            sx={{ flex: 1, minWidth: 140, maxWidth: 280, color: "info.main" }}
          />
          <IconButton
            aria-label="Acercar imagen"
            onClick={zoomIn}
            disabled={zoom >= ZOOM_MAX}
            sx={{ color: "#fff" }}
          >
            <ZoomInOutlinedIcon />
          </IconButton>
          <Typography
            variant="caption"
            sx={{ minWidth: 44, textAlign: "center", color: "rgba(255,255,255,0.85)" }}
          >
            {Math.round(zoom * 100)}%
          </Typography>
          <Button
            size="small"
            variant="text"
            onClick={() => setZoom(1)}
            startIcon={<RestartAltOutlinedIcon />}
            sx={{
              color: "rgba(255,255,255,0.85)",
              "&:hover": { color: "#fff", backgroundColor: "rgba(255,255,255,0.08)" },
              "&:focus-visible": { color: "#fff", outline: "2px solid #fff", outlineOffset: 2 },
            }}
          >
            Restablecer
          </Button>
        </Stack>
      </DialogTitle>
      <DialogContent
        dividers
        sx={{ p: 0, bgcolor: "#080808", overflow: "auto", display: "block" }}
      >
        {image?.url && (
          <Box
            sx={{
              minWidth: "100%",
              minHeight: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: zoom > 1 ? "flex-start" : "center",
              p: { xs: 1, sm: 2 },
              boxSizing: "border-box",
            }}
          >
            <Box
              component="img"
              src={image.url}
              alt={image.name || title}
              sx={{
                display: "block",
                width: `${zoom * 100}%`,
                maxWidth: "none",
                height: "auto",
                flexShrink: 0,
              }}
            />
          </Box>
        )}
      </DialogContent>
    </Dialog>
  );
}

ImageZoomDialog.defaultProps = {
  image: null,
  title: "Imagen original",
  onClose: () => {},
};

ImageZoomDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  image: PropTypes.shape({
    url: PropTypes.string,
    name: PropTypes.string,
  }),
  onClose: PropTypes.func,
  title: PropTypes.string,
};

export default ImageZoomDialog;
