import PropTypes from "prop-types";

import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";

function PageHeader({ icon, title, subtitle, actions, mb = 3 }) {
  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      justifyContent="space-between"
      alignItems={{ xs: "stretch", sm: "center" }}
      spacing={{ xs: 1.5, sm: 2 }}
      mb={mb}
    >
      <Stack direction="row" spacing={1.5} alignItems="center" minWidth={0}>
        {icon ? (
          <Box
            sx={{
              display: { xs: "none", sm: "flex" },
              alignItems: "center",
              justifyContent: "center",
              width: 46,
              height: 46,
              borderRadius: 2,
              flexShrink: 0,
              bgcolor: "action.hover",
              color: "primary.main",
              "& svg": { fontSize: 24 },
            }}
          >
            {icon}
          </Box>
        ) : null}
        <Box minWidth={0}>
          <Typography
            component="h1"
            variant="h4"
            fontWeight={700}
            sx={{
              fontSize: { xs: "1.45rem", sm: "1.9rem" },
              lineHeight: 1.2,
              overflowWrap: "anywhere",
            }}
          >
            {title}
          </Typography>
          {subtitle ? (
            <Typography
              color="text.secondary"
              sx={{ mt: 0.5, fontSize: { xs: "0.85rem", sm: "0.95rem" } }}
            >
              {subtitle}
            </Typography>
          ) : null}
        </Box>
      </Stack>

      {actions ? (
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          useFlexGap
          flexWrap="wrap"
          sx={{
            flexShrink: 0,
            "& .MuiButton-root": { whiteSpace: "nowrap" },
          }}
        >
          {actions}
        </Stack>
      ) : null}
    </Stack>
  );
}

PageHeader.defaultProps = {
  icon: null,
  subtitle: "",
  actions: null,
  mb: 3,
};

PageHeader.propTypes = {
  icon: PropTypes.node,
  title: PropTypes.string.isRequired,
  subtitle: PropTypes.string,
  actions: PropTypes.node,
  mb: PropTypes.number,
};

export default PageHeader;
