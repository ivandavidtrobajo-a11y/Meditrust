// react-router-dom components
import { Link } from "react-router-dom";

// prop-types is a library for typechecking of props.
import PropTypes from "prop-types";

// @mui material components
import { Breadcrumbs as MuiBreadcrumbs } from "@mui/material";
import Icon from "@mui/material/Icon";

// Material Dashboard 2 React components
import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";

const ROUTE_LABELS = {
  dashboard: "Inicio",
  "doctor-dashboard": "Panel médico",
  "patient-dashboard": "Mi embarazo",
  "patient-capture": "Captura de datos",
  "user-management": "Gestión de usuarios",
  "user-profile": "Mi perfil",
  Medistrust: "MedisTrust",
  smartwatch: "Smartwatch",
  auth: "Acceso",
  login: "Iniciar sesión",
  register: "Registro",
  "forgot-password": "Recuperar contraseña",
  "reset-password": "Restablecer contraseña",
};

const formatRoute = (value) => {
  if (!value) return "";
  return ROUTE_LABELS[value] || String(value).replace(/[-_]/g, " ");
};

function Breadcrumbs({ icon, title, route, light }) {
  const routes = route.slice(0, -1);

  return (
    <MDBox mr={{ xs: 0, xl: 8 }} sx={{ minWidth: 0, flex: 1, overflow: "hidden" }}>
      <MuiBreadcrumbs
        sx={{
          display: { xs: "none", sm: "flex" },
          "& .MuiBreadcrumbs-separator": {
            color: ({ palette: { white, grey } }) => (light ? white.main : grey[600]),
          },
        }}
      >
        <Link to="/">
          <MDTypography
            component="span"
            variant="body2"
            color={light ? "white" : "dark"}
            opacity={light ? 0.8 : 0.5}
            sx={{ lineHeight: 1.2 }}
          >
            <Icon>{icon}</Icon>
          </MDTypography>
        </Link>
        {routes.map((el) => (
          <Link to={`/${el}`} key={el}>
            <MDTypography
              component="span"
              variant="button"
              fontWeight="regular"
              textTransform="capitalize"
              color={light ? "white" : "dark"}
              opacity={light ? 0.8 : 0.5}
              sx={{ lineHeight: 1.2 }}
            >
              {formatRoute(el)}
            </MDTypography>
          </Link>
        ))}
        <MDTypography
          variant="button"
          fontWeight="regular"
          textTransform="capitalize"
          color={light ? "white" : "dark"}
          sx={{ lineHeight: 1.2 }}
        >
          {formatRoute(title)}
        </MDTypography>
      </MuiBreadcrumbs>
    </MDBox>
  );
}

// Setting default values for the props of Breadcrumbs
Breadcrumbs.defaultProps = {
  light: false,
};

// Typechecking props for the Breadcrumbs
Breadcrumbs.propTypes = {
  icon: PropTypes.node.isRequired,
  title: PropTypes.string.isRequired,
  route: PropTypes.oneOfType([PropTypes.string, PropTypes.array]).isRequired,
  light: PropTypes.bool,
};

export default Breadcrumbs;
