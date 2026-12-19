import { createContext, useContext, useReducer, useMemo, useState, useEffect, useCallback, useRef } from "react";
import PropTypes from "prop-types";
import { useLocation, useNavigate } from "react-router-dom";
import AuthService from "services/auth-service";
import { getAuthToken } from "services/api-client";
import lightPalette from "assets/theme/base/colors";
import darkPalette from "assets/theme-dark/base/colors";

const MaterialUI = createContext();

// La conversación y su historial viven en sessionStorage con claves por usuario.
// Al cerrar sesión o invalidar el token no deben quedar restos de otra cuenta en la pestaña.
const clearChatSessionStorage = () => {
  try {
    const keys = [];
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index);
      if (key && key.startsWith("meditrust.chat.")) keys.push(key);
    }
    keys.forEach((key) => sessionStorage.removeItem(key));
  } catch (error) {
    console.warn("No se pudo limpiar el historial local del chat", error);
  }
};

export const AuthContext = createContext({
  isAuthenticated: false, isLoading: true, user: null,
  login: () => {}, register: () => {}, logout: () => {},
});

export const getRoleHomePath = (role) => {
  if (role === "embarazada") return "/patient-dashboard";
  if (role === "medico") return "/doctor-dashboard";
  if (role === "admin") return "/dashboard";
  return "/auth/login";
};

const normalizeUser = (response) => {
  const profile = response?.data?.data || response?.data || response?.user || response;
  const attributes = profile?.attributes || profile || {};
  const id = profile?.id || attributes?.id;
  if (!id || !attributes?.role) return null;
  return { id: String(id), name: attributes.name || "", email: attributes.email || "",
    role: String(attributes.role).trim().toLowerCase(), profile_image: attributes.profile_image || null };
};

const AuthContextProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const navigateRef = useRef(navigate);
  const pathnameRef = useRef(pathname);
  navigateRef.current = navigate;
  pathnameRef.current = pathname;
  const validationSequence = useRef(0);

  const logout = useCallback(() => {
    validationSequence.current += 1;
    const tokenBeforeLogout = getAuthToken();
    // Revoca el token en el servidor antes de borrarlo localmente. Si la red
    // falla, el cierre de sesión local debe completarse igualmente.
    try {
      const request = AuthService.logout(tokenBeforeLogout);
      if (request && typeof request.catch === "function") request.catch(() => {});
    } catch (error) {
      console.warn("No se pudo revocar el token en el servidor", error);
    }
    sessionStorage.removeItem("token");
    clearChatSessionStorage();
    setUser(null);
    setIsLoading(false);
    navigate("/auth/login", { replace: true });
  }, [navigate]);

  const login = useCallback((token, responseUser) => {
    const currentUser = normalizeUser(responseUser);
    if (!token || !currentUser) throw new Error("La respuesta de autenticación no contiene token y rol válidos.");
    validationSequence.current += 1;
    clearChatSessionStorage();
    sessionStorage.setItem("token", token);
    setUser(currentUser);
    setIsLoading(false);
    navigate(getRoleHomePath(currentUser.role), { replace: true });
  }, [navigate]);

  const register = login;

  useEffect(() => {
    let mounted = true;

    const synchronizeSession = () => {
      const token = sessionStorage.getItem("token");
      const sequence = ++validationSequence.current;

      // Never keep showing the previous account while the new token is checked.
      setUser(null);
      if (!token) {
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      AuthService.getProfile()
        .then((response) => {
          if (!mounted || sequence !== validationSequence.current || sessionStorage.getItem("token") !== token) return;
          const currentUser = normalizeUser(response);
          if (!currentUser) throw new Error("La API no devolvió una identidad válida.");
          setUser(currentUser);
          setIsLoading(false);

          // Restore the role home only from the root or authentication screens.
          // Preserve deep links when the user refreshes a protected page.
          const currentPath = pathnameRef.current;
          if (currentPath === "/" || currentPath.startsWith("/auth/")) {
            navigateRef.current(getRoleHomePath(currentUser.role), { replace: true });
          }
        })
        .catch(() => {
          if (!mounted || sequence !== validationSequence.current || sessionStorage.getItem("token") !== token) return;
          sessionStorage.removeItem("token");
          clearChatSessionStorage();
          setUser(null);
          setIsLoading(false);
          navigateRef.current("/auth/login", { replace: true });
        });
    };

    const onSessionInvalid = () => {
      validationSequence.current += 1;
      sessionStorage.removeItem("token");
      clearChatSessionStorage();
      setUser(null);
      setIsLoading(false);
      navigateRef.current("/auth/login", { replace: true });
    };

    window.addEventListener("meditrust:session-invalid", onSessionInvalid);
    synchronizeSession();

    return () => {
      mounted = false;
      validationSequence.current += 1;
      window.removeEventListener("meditrust:session-invalid", onSessionInvalid);
    };
  }, []);

  const value = useMemo(() => ({
    isAuthenticated: Boolean(user), isLoading, user, login, register, logout,
  }), [user, isLoading, login, register, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

function reducer(state, action) {
  switch (action.type) {
    case "MINI_SIDENAV": return { ...state, miniSidenav: action.value };
    case "TRANSPARENT_SIDENAV": return { ...state, transparentSidenav: action.value };
    case "WHITE_SIDENAV": return { ...state, whiteSidenav: action.value };
    case "SIDENAV_COLOR": return { ...state, sidenavColor: action.value };
    case "TRANSPARENT_NAVBAR": return { ...state, transparentNavbar: action.value };
    case "FIXED_NAVBAR": return { ...state, fixedNavbar: action.value };
    case "OPEN_CONFIGURATOR": return { ...state, openConfigurator: action.value };
    case "DIRECTION": return { ...state, direction: action.value };
    case "LAYOUT": return { ...state, layout: action.value };
    case "DARKMODE": return { ...state, darkMode: action.value };
    default: throw new Error(`Unhandled action type: ${action.type}`);
  }
}

function MaterialUIControllerProvider({ children }) {
  const initialState = { miniSidenav: false, transparentSidenav: false, whiteSidenav: false,
    sidenavColor: "info", transparentNavbar: true, fixedNavbar: true, openConfigurator: false,
    direction: "ltr", layout: "dashboard", darkMode: false };
  const [controller, dispatch] = useReducer(reducer, initialState);
  const value = useMemo(() => [controller, dispatch], [controller, dispatch]);

  // Expone el color de navegación elegido como variable CSS para que cualquier
  // componente (por ejemplo, el contorno de las tarjetas) lo consuma en tiempo real.
  useEffect(() => {
    const palette = controller.darkMode ? darkPalette : lightPalette;
    const accent = palette?.gradients?.[controller.sidenavColor]?.main
      || palette?.[controller.sidenavColor]?.main
      || palette?.info?.main
      || "#1A73E8";
    document.documentElement.style.setProperty("--meditrust-accent", accent);
  }, [controller.darkMode, controller.sidenavColor]);

  return <MaterialUI.Provider value={value}>{children}</MaterialUI.Provider>;
}
function useMaterialUIController() {
  const context = useContext(MaterialUI);
  if (!context) throw new Error("useMaterialUIController should be used inside the MaterialUIControllerProvider.");
  return context;
}
MaterialUIControllerProvider.propTypes = { children: PropTypes.node.isRequired };
const setMiniSidenav = (dispatch, value) => dispatch({ type: "MINI_SIDENAV", value });
const setTransparentSidenav = (dispatch, value) => dispatch({ type: "TRANSPARENT_SIDENAV", value });
const setWhiteSidenav = (dispatch, value) => dispatch({ type: "WHITE_SIDENAV", value });
const setSidenavColor = (dispatch, value) => dispatch({ type: "SIDENAV_COLOR", value });
const setTransparentNavbar = (dispatch, value) => dispatch({ type: "TRANSPARENT_NAVBAR", value });
const setFixedNavbar = (dispatch, value) => dispatch({ type: "FIXED_NAVBAR", value });
const setOpenConfigurator = (dispatch, value) => dispatch({ type: "OPEN_CONFIGURATOR", value });
const setDirection = (dispatch, value) => dispatch({ type: "DIRECTION", value });
const setLayout = (dispatch, value) => dispatch({ type: "LAYOUT", value });
const setDarkMode = (dispatch, value) => dispatch({ type: "DARKMODE", value });
export { AuthContextProvider, MaterialUIControllerProvider, useMaterialUIController,
  setMiniSidenav, setTransparentSidenav, setWhiteSidenav, setSidenavColor, setTransparentNavbar,
  setFixedNavbar, setOpenConfigurator, setDirection, setLayout, setDarkMode };
