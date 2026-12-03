import { useEffect, useState } from "react";
import { useLocation, NavLink } from "react-router-dom";
import { useContext } from "react";
import { AuthContext } from "context";
import PropTypes from "prop-types";
import List from "@mui/material/List";
import Divider from "@mui/material/Divider";
import Link from "@mui/material/Link";
import Icon from "@mui/material/Icon";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import SidenavCollapse from "examples/Sidenav/SidenavCollapse";
import SidenavRoot from "examples/Sidenav/SidenavRoot";
import sidenavLogoLabel from "examples/Sidenav/styles/sidenav";
import AuthService from "services/auth-service";
import { authenticatedFetch } from "services/api-client";
import {
  useMaterialUIController,
  setMiniSidenav,
  setTransparentSidenav,
  setWhiteSidenav,
  setOpenConfigurator,
} from "context";

const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";

function Sidenav({ color, brand, brandName, routes, ...rest }) {
  const authContext = useContext(AuthContext);
  const visibleRoutes = routes.filter(
    (item) => !item.allowedRoles || item.allowedRoles.includes(authContext.user?.role)
  );
  const [controller, dispatch] = useMaterialUIController();
  const { miniSidenav, transparentSidenav, whiteSidenav, darkMode, sidenavColor } = controller;
  const [openIncidents, setOpenIncidents] = useState(0);
  const isAdmin = authContext.user?.role === "admin";
  const location = useLocation();
  const theme = useTheme();
  const isMobileDrawer = useMediaQuery(theme.breakpoints.down("lg"));

  useEffect(() => {
    if (!isAdmin) {
      setOpenIncidents(0);
      return undefined;
    }
    let active = true;
    const loadIncidentBadge = async () => {
      try {
        const response = await authenticatedFetch(`${API_BASE}/admin/incidents/summary`);
        if (!response.ok) return;
        const body = await response.json().catch(() => ({}));
        if (active) setOpenIncidents(Number(body?.counts?.open || 0));
      } catch {
        // El badge es informativo: un fallo de red no debe romper el menú.
      }
    };
    loadIncidentBadge();
    const timer = setInterval(loadIncidentBadge, 60000);
    window.addEventListener("meditrust:incidents-updated", loadIncidentBadge);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("meditrust:incidents-updated", loadIncidentBadge);
    };
  }, [isAdmin]);

  let textColor = "white";
  if (transparentSidenav || (whiteSidenav && !darkMode)) textColor = "dark";
  else if (whiteSidenav && darkMode) textColor = "inherit";

  const closeSidenav = () => setMiniSidenav(dispatch, true);
  const handleOpenConfigurator = () => {
    closeSidenav();
    setOpenConfigurator(dispatch, true);
  };
  const handleLogOut = async () => {
    closeSidenav();
    try {
      await AuthService.logout();
    } catch {
      // La sesión local se cierra aunque el endpoint no responda.
    }
    authContext.logout();
  };
  const isRouteActive = (route) =>
    Boolean(route && (location.pathname === route || location.pathname.startsWith(`${route}/`)));

  useEffect(() => {
    function handleMiniSidenav() {
      const compact = window.innerWidth < 1200;
      setMiniSidenav(dispatch, compact);
      setTransparentSidenav(dispatch, compact ? false : transparentSidenav);
      setWhiteSidenav(dispatch, compact ? false : whiteSidenav);
    }
    handleMiniSidenav();
    window.addEventListener("resize", handleMiniSidenav);
    return () => window.removeEventListener("resize", handleMiniSidenav);
  }, [dispatch, location.pathname, transparentSidenav, whiteSidenav]);

  const renderRoutes = visibleRoutes.map(
    ({ type, name, icon, title, key, href, route }) => {
      if (type === "collapse") {
        const itemKey = key || route || href || name;
        return (
          <SidenavCollapse
            key={itemKey}
            component={href ? Link : NavLink}
            to={href ? undefined : route}
            href={href}
            target={href ? "_blank" : undefined}
            rel={href ? "noreferrer" : undefined}
            onClick={isMobileDrawer && !href ? closeSidenav : undefined}
            name={name}
            icon={icon}
            active={isRouteActive(route)}
            badge={key === "incident-center" ? openIncidents : 0}
          />
        );
      }
      if (type === "title") {
        return (
          <MDTypography
            key={key || title}
            color={textColor}
            display="block"
            variant="caption"
            fontWeight="bold"
            textTransform="uppercase"
            pl={3}
            mt={2}
            mb={1}
            ml={1}
          >
            {title}
          </MDTypography>
        );
      }
      if (type === "divider") {
        return (
          <Divider
            key={key || "sidenav-divider"}
            light={
              (!darkMode && !whiteSidenav && !transparentSidenav) ||
              (darkMode && !transparentSidenav && whiteSidenav)
            }
          />
        );
      }
      return null;
    }
  );

  const renderExampleRoutes = visibleRoutes.map(({ type, name, icon, key, href, route }) => {
    if (type !== "examples") return null;
    const itemKey = key || route || href || name;
    return (
      <SidenavCollapse
        key={itemKey}
        component={href ? Link : NavLink}
        to={href ? undefined : route}
        href={href}
        target={href ? "_blank" : undefined}
        rel={href ? "noreferrer" : undefined}
        onClick={isMobileDrawer && !href ? closeSidenav : undefined}
        name={name}
        icon={icon}
        active={isRouteActive(route)}
        badge={key === "incident-center" ? openIncidents : 0}
      />
    );
  });

  const renderAdminRoutes = visibleRoutes.map(({ type, name, icon, key, href, route }) => {
    if (type !== "admin") return null;
    const itemKey = key || route || href || name;
    return (
      <SidenavCollapse
        key={itemKey}
        component={href ? Link : NavLink}
        to={href ? undefined : route}
        href={href}
        target={href ? "_blank" : undefined}
        rel={href ? "noreferrer" : undefined}
        onClick={isMobileDrawer && !href ? closeSidenav : undefined}
        name={name}
        icon={icon}
        active={isRouteActive(route)}
        badge={key === "incident-center" ? openIncidents : 0}
      />
    );
  });

  return (
    <SidenavRoot
      {...rest}
      variant={isMobileDrawer ? "temporary" : "permanent"}
      open={isMobileDrawer ? !miniSidenav : true}
      onClose={closeSidenav}
      ModalProps={{ keepMounted: true }}
      ownerState={{ transparentSidenav, whiteSidenav, miniSidenav, darkMode }}
      sx={{ "& .MuiDrawer-paper": { display: "flex", flexDirection: "column" } }}
    >
      <MDBox pt={3} pb={1} px={3} textAlign="center" position="relative">
        {isMobileDrawer && (
          <MDBox
            position="absolute"
            top={0}
            right={0}
            p={1.5}
            onClick={closeSidenav}
            sx={{ cursor: "pointer" }}
          >
            <MDTypography variant="h6" color="secondary">
              <Icon>close</Icon>
            </MDTypography>
          </MDBox>
        )}
        <MDBox
          component={NavLink}
          to="/"
          display="flex"
          alignItems="center"
          justifyContent="center"
          onClick={isMobileDrawer ? closeSidenav : undefined}
        >
          {brand && <MDBox component="img" src={brand} alt="Brand" width="2rem" />}
          <MDBox
            width={!brandName && "100%"}
            sx={(currentTheme) =>
              sidenavLogoLabel(currentTheme, {
                miniSidenav: isMobileDrawer ? false : miniSidenav,
              })
            }
          >
            <MDTypography component="h6" variant="button" fontWeight="medium" color={textColor}>
              {brandName}
            </MDTypography>
          </MDBox>
        </MDBox>
      </MDBox>
      <Divider
        light={
          (!darkMode && !whiteSidenav && !transparentSidenav) ||
          (darkMode && !transparentSidenav && whiteSidenav)
        }
      />
      <List sx={{ px: 1, pb: 2, flexGrow: 1 }}>
        {visibleRoutes.some((item) => item.type === "admin") && (
          <>
            <MDBox display="flex" flexDirection="column" alignItems="stretch">
              <MDTypography
                color={textColor}
                variant="caption"
                fontWeight="medium"
                pl="1.5rem"
                py={1}
              >
                Administración
              </MDTypography>
              {renderAdminRoutes}
            </MDBox>
            <Divider
              sx={{ my: 1 }}
              light={
                (!darkMode && !whiteSidenav && !transparentSidenav) ||
                (darkMode && !transparentSidenav && whiteSidenav)
              }
            />
          </>
        )}
        {visibleRoutes.some((item) => item.type === "examples") && (
          <>
            <MDBox display="flex" flexDirection="column" alignItems="stretch">
              <MDTypography
                color={textColor}
                variant="caption"
                fontWeight="medium"
                pl="1.5rem"
                py={1}
              >
                Usuarios
              </MDTypography>
              {renderExampleRoutes}
            </MDBox>
            <Divider
              sx={{ my: 1 }}
              light={
                (!darkMode && !whiteSidenav && !transparentSidenav) ||
                (darkMode && !transparentSidenav && whiteSidenav)
              }
            />
          </>
        )}
        {renderRoutes}
      </List>
      {isMobileDrawer && (
        <MDBox px={1} pb={2} pt={1}>
          <Divider
            sx={{ mb: 1 }}
            light={
              (!darkMode && !whiteSidenav && !transparentSidenav) ||
              (darkMode && !transparentSidenav && whiteSidenav)
            }
          />
          <MDBox
            component={NavLink}
            to="/user-profile"
            onClick={closeSidenav}
            color={textColor}
            display="flex"
            alignItems="center"
            px={2}
            py={1.25}
            sx={{ borderRadius: 1, "&:hover": { backgroundColor: "action.hover" } }}
          >
            <Icon sx={{ mr: 1.5 }}>account_circle</Icon>
            <MDTypography variant="button" color="inherit" fontWeight="medium">
              Perfil
            </MDTypography>
          </MDBox>
          <MDBox
            component="button"
            type="button"
            onClick={handleOpenConfigurator}
            color={textColor}
            display="flex"
            alignItems="center"
            px={2}
            py={1.25}
            sx={{
              width: "100%",
              border: 0,
              background: "none",
              cursor: "pointer",
              borderRadius: 1,
              "&:hover": { backgroundColor: "action.hover" },
            }}
          >
            <Icon sx={{ mr: 1.5 }}>settings</Icon>
            <MDTypography variant="button" color="inherit" fontWeight="medium">
              Configuración
            </MDTypography>
          </MDBox>
          <MDBox
            component="button"
            type="button"
            onClick={handleLogOut}
            color={textColor}
            display="flex"
            alignItems="center"
            px={2}
            py={1.25}
            sx={{
              width: "100%",
              border: 0,
              background: "none",
              cursor: "pointer",
              borderRadius: 1,
              "&:hover": { backgroundColor: "action.hover" },
            }}
          >
            <Icon sx={{ mr: 1.5 }}>logout</Icon>
            <MDTypography variant="button" color="inherit" fontWeight="medium">
              Salir
            </MDTypography>
          </MDBox>
        </MDBox>
      )}
    </SidenavRoot>
  );
}

Sidenav.defaultProps = { color: "info", brand: "" };
Sidenav.propTypes = {
  color: PropTypes.oneOf(["primary", "secondary", "info", "success", "warning", "error", "dark"]),
  brand: PropTypes.string,
  brandName: PropTypes.string.isRequired,
  routes: PropTypes.arrayOf(PropTypes.object).isRequired,
};
export default Sidenav;
