import { useCallback, useState, useEffect, useContext } from "react";
import { useLocation, Link, useNavigate } from "react-router-dom";
import PropTypes from "prop-types";
import AppBar from "@mui/material/AppBar";
import Toolbar from "@mui/material/Toolbar";
import IconButton from "@mui/material/IconButton";
import Badge from "@mui/material/Badge";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Divider from "@mui/material/Divider";
import Icon from "@mui/material/Icon";
import MDBox from "components/MDBox";
import MDInput from "components/MDInput";
import MDTypography from "components/MDTypography";
import Breadcrumbs from "examples/Breadcrumbs";
import NotificationItem from "examples/Items/NotificationItem";
import AuthService from "services/auth-service";
import { fetchIncidentNotifications, markIncidentNotificationsRead } from "services/incident-service";
import brandWhite from "assets/images/logo-ct.png";
import brandDark from "assets/images/logo-ct-dark.png";
import {
  navbar, navbarContainer, navbarRow, navbarIconButton, navbarMobileMenu,
} from "examples/Navbars/DashboardNavbar/styles";
import {
  useMaterialUIController, setTransparentNavbar, setMiniSidenav, setOpenConfigurator,
} from "context";
import MDButton from "components/MDButton";
import { AuthContext } from "context";

const formatNotificationDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
};

function DashboardNavbar({ absolute, light, isMini }) {
  const authContext = useContext(AuthContext);
  const [navbarType, setNavbarType] = useState("static");
  const [controller, dispatch] = useMaterialUIController();
  const { miniSidenav, transparentNavbar, fixedNavbar, openConfigurator, darkMode } = controller;
  const [openMenu, setOpenMenu] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const route = useLocation().pathname.split("/").slice(1);
  const navigate = useNavigate();
  const isAdmin = authContext?.user?.role === "admin";

  useEffect(() => {
    setNavbarType(fixedNavbar ? "sticky" : "static");
    function handleTransparentNavbar() {
      setTransparentNavbar(dispatch, (fixedNavbar && window.scrollY === 0) || !fixedNavbar);
    }
    window.addEventListener("scroll", handleTransparentNavbar);
    handleTransparentNavbar();
    return () => window.removeEventListener("scroll", handleTransparentNavbar);
  }, [dispatch, fixedNavbar]);

  const handleMiniSidenav = () => setMiniSidenav(dispatch, !miniSidenav);
  const handleConfiguratorOpen = () => setOpenConfigurator(dispatch, !openConfigurator);
  const handleOpenMenu = (event) => setOpenMenu(event.currentTarget);
  const handleCloseMenu = () => setOpenMenu(null);

  const loadNotifications = useCallback(async () => {
    if (!isAdmin) {
      setNotifications([]);
      setUnreadNotifications(0);
      return;
    }
    setNotificationsLoading(true);
    const result = await fetchIncidentNotifications({ limit: 12 });
    setNotifications(result.notifications);
    setUnreadNotifications(result.unread);
    setNotificationsLoading(false);
  }, [isAdmin]);

  useEffect(() => {
    loadNotifications();
    if (!isAdmin) return undefined;
    const timer = setInterval(loadNotifications, 30000);
    const handleUpdated = () => loadNotifications();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") loadNotifications();
    };
    window.addEventListener("meditrust:incidents-updated", handleUpdated);
    window.addEventListener("meditrust:notifications-updated", handleUpdated);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener("meditrust:incidents-updated", handleUpdated);
      window.removeEventListener("meditrust:notifications-updated", handleUpdated);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [isAdmin, loadNotifications]);

  const handleNotificationClick = async (notification) => {
    handleCloseMenu();
    if (!notification.read) {
      const updated = await markIncidentNotificationsRead([notification.id]);
      if (updated) {
        setNotifications((previous) => previous.map((item) => (
          item.id === notification.id ? { ...item, read: true } : item
        )));
        setUnreadNotifications((count) => Math.max(0, count - 1));
      }
    }
    const status = notification.status === "resolved" ? "resolved" : "open";
    navigate(`/incident-center?status=${status}`);
  };

  const handleMarkAllRead = async () => {
    const updated = await markIncidentNotificationsRead([]);
    if (updated) {
      setNotifications((previous) => previous.map((item) => ({ ...item, read: true })));
      setUnreadNotifications(0);
    }
  };

  const renderMenu = () => (
    <Menu
      anchorEl={openMenu}
      anchorReference={null}
      anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
      open={Boolean(openMenu)}
      onClose={handleCloseMenu}
      sx={{ mt: 2 }}
      PaperProps={{ sx: { minWidth: 320, maxWidth: 390 } }}
    >
      <MDBox px={2} py={1.25} display="flex" alignItems="center" justifyContent="space-between" gap={2}>
        <MDTypography variant="button" fontWeight="bold">Notificaciones</MDTypography>
        {unreadNotifications > 0 && (
          <MDTypography
            component="button"
            type="button"
            variant="caption"
            color="info"
            onClick={handleMarkAllRead}
            sx={{ border: 0, background: "none", cursor: "pointer", p: 0 }}
          >
            Marcar leídas
          </MDTypography>
        )}
      </MDBox>
      <Divider />
      {notificationsLoading && notifications.length === 0 ? (
        <MDBox px={2} py={2}>
          <MDTypography variant="caption" color="text">Cargando notificaciones...</MDTypography>
        </MDBox>
      ) : notifications.length === 0 ? (
        <MDBox px={2} py={2}>
          <MDTypography variant="caption" color="text">Sin notificaciones por ahora.</MDTypography>
        </MDBox>
      ) : (
        notifications.map((notification) => (
          <NotificationItem
            key={notification.id}
            icon={(
              <Icon color={notification.type === "incident_resolved" ? "success" : "error"}>
                {notification.type === "incident_resolved" ? "check_circle" : "report_problem"}
              </Icon>
            )}
            title={notification.title}
            description={notification.message}
            dateTime={`${formatNotificationDate(notification.created_at)}${notification.read ? "" : " · Nueva"}`}
            onClick={() => handleNotificationClick(notification)}
            sx={{ backgroundColor: notification.read ? "transparent" : "action.hover" }}
          />
        ))
      )}
      <Divider />
      <MenuItem onClick={() => { handleCloseMenu(); navigate("/incident-center"); }}>
        <MDTypography variant="button" color="info">Abrir centro de incidencias</MDTypography>
      </MenuItem>
    </Menu>
  );

  const iconsStyle = ({ palette: { dark, white, text }, functions: { rgba } }) => ({
    color: () => {
      let colorValue = light || darkMode ? white.main : dark.main;
      if (transparentNavbar && !light) colorValue = darkMode ? rgba(text.main, 0.6) : text.main;
      return colorValue;
    },
  });

  const handleLogOut = async () => {
    await AuthService.logout();
    authContext.logout();
    navigate("/auth/login");
  };

  return (
    <AppBar
      position={absolute ? "absolute" : navbarType}
      color="inherit"
      sx={(currentTheme) => navbar(currentTheme, { transparentNavbar, absolute, light, darkMode })}
    >
      <Toolbar sx={(currentTheme) => navbarContainer(currentTheme)}>
        <MDBox
          color="inherit"
          sx={(currentTheme) => ({
            ...navbarRow(currentTheme, { isMini }),
            flex: "1 1 auto",
            width: "auto",
            justifyContent: "flex-start",
          })}
        >
          <MDBox
            component={Link}
            to="/"
            aria-label="Ir al inicio"
            sx={{
              display: { xs: "flex", sm: "none" },
              alignItems: "center",
              gap: 1,
              minWidth: 0,
              color: "inherit",
              textDecoration: "none",
            }}
          >
            <MDBox
              component="img"
              src={darkMode ? brandWhite : brandDark}
              alt="Meditrust"
              sx={{ width: { xs: 38, sm: 30 }, height: { xs: 38, sm: 30 }, objectFit: "contain", flexShrink: 0 }}
            />
            <MDTypography
              variant="h6"
              fontWeight="bold"
              color={light || darkMode ? "white" : "dark"}
              noWrap
              sx={{ fontSize: { xs: "1.35rem", sm: "1.05rem" } }}
            >
              Meditrust
            </MDTypography>
          </MDBox>
          <Breadcrumbs icon="home" title={route[route.length - 1]} route={route} light={light} />
        </MDBox>
        {!isMini && (
          <MDBox
            sx={(currentTheme) => ({
              ...navbarRow(currentTheme, { isMini }),
              flex: "0 0 auto",
              width: "auto",
              justifyContent: "flex-end",
            })}
          >
            <MDBox pr={1} sx={{ display: { xs: "none", sm: "block" } }}>
              <MDInput label="Buscar" />
            </MDBox>
            <MDBox display="flex" alignItems="center" color={light ? "white" : "inherit"}>
              <MDBox sx={{ display: { xs: "none", lg: "inline-flex" } }}>
                <Link to="/user-profile" aria-label="Perfil">
                  <IconButton sx={navbarIconButton} size="small" disableRipple aria-label="Perfil">
                    <Icon sx={iconsStyle}>account_circle</Icon>
                  </IconButton>
                </Link>
              </MDBox>
              <IconButton
                size="small"
                disableRipple
                color="inherit"
                sx={navbarMobileMenu}
                onClick={handleMiniSidenav}
                aria-label={miniSidenav ? "Abrir navegación" : "Cerrar navegación"}
              >
                <Icon sx={iconsStyle} fontSize="medium">
                  {miniSidenav ? "menu" : "menu_open"}
                </Icon>
              </IconButton>
              <IconButton
                size="small"
                disableRipple
                color="inherit"
                sx={(theme) => ({ ...navbarIconButton(theme), display: { xs: "none", lg: "inline-flex" } })}
                onClick={handleConfiguratorOpen}
                aria-label="Configuración visual"
              >
                <Icon sx={iconsStyle}>settings</Icon>
              </IconButton>
              <IconButton
                size="small"
                disableRipple
                color="inherit"
                sx={(theme) => ({ ...navbarIconButton(theme), display: "inline-flex" })}
                aria-controls="notification-menu"
                aria-haspopup="true"
                onClick={handleOpenMenu}
                aria-label="Notificaciones"
              >
                <Badge badgeContent={unreadNotifications} color="error" max={99} overlap="circular">
                  <Icon sx={iconsStyle}>notifications</Icon>
                </Badge>
              </IconButton>
              {renderMenu()}
              <MDBox sx={{ display: { xs: "none", lg: "block" } }}>
                <MDButton variant="gradient" color="info" size="small" type="button" onClick={handleLogOut}>
                  Salir
                </MDButton>
              </MDBox>
            </MDBox>
          </MDBox>
        )}
      </Toolbar>
    </AppBar>
  );
}

DashboardNavbar.defaultProps = { absolute: false, light: false, isMini: false };
DashboardNavbar.propTypes = {
  absolute: PropTypes.bool,
  light: PropTypes.bool,
  isMini: PropTypes.bool,
};
export default DashboardNavbar;
