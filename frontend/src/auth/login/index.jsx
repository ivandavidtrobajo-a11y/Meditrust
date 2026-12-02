import { useContext, useState } from "react";

// react-router-dom components
import { Link } from "react-router-dom";

// @mui material components
import Card from "@mui/material/Card";
import Switch from "@mui/material/Switch";

// Material Dashboard 2 React components
import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import MDInput from "components/MDInput";
import MDButton from "components/MDButton";

// Authentication layout components
import BasicLayoutLanding from "layouts/authentication/components/BasicLayoutLanding";

// Images
import bgImage from "assets/images/login-bg-meditrust.jpg";

import AuthService from "services/auth-service";
import { AuthContext } from "context";

function Login() {
  const authContext = useContext(AuthContext);

  const [credentialsErros, setCredentialsError] = useState(null);
  const [rememberMe, setRememberMe] = useState(false);

  const [inputs, setInputs] = useState({
    email: "",
    password: "",
  });

  const [errors, setErrors] = useState({
    emailError: false,
    passwordError: false,
  });

  const handleSetRememberMe = () => setRememberMe(!rememberMe);

  const changeHandler = (e) => {
    setInputs({
      ...inputs,
      [e.target.name]: e.target.value,
    });
  };

  const submitHandler = async (e) => {
    // check rememeber me?
    e.preventDefault();

    const mailFormat = /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/;

    if (inputs.email.trim().length === 0 || !inputs.email.trim().match(mailFormat)) {
      setErrors({ ...errors, emailError: true });
      return;
    }

    if (inputs.password.trim().length < 6) {
      setErrors({ ...errors, passwordError: true });
      return;
    }

    const newUser = { email: inputs.email, password: inputs.password };

    const myData = {
      data: {
        type: "token",
        attributes: { ...newUser },
      },
    };

    try {
      const response = await AuthService.login(myData);
      authContext.login(response.access_token, response.user);
    } catch (res) {
      const message = res?.detail || res?.message || res?.errors?.[0]?.detail || "No se pudo iniciar sesión. Verifica tus datos e inténtalo de nuevo.";
      setCredentialsError(message);
      console.error("Login error:", res);
    }

    return () => {
      setInputs({
        email: "",
        password: "",
      });

      setErrors({
        emailError: false,
        passwordError: false,
      });
    };
  };

  return (
    <BasicLayoutLanding image={bgImage}>
      <Card
        sx={{
          borderRadius: 4,
          backgroundColor: "rgba(255, 255, 255, 0.92)",
          backdropFilter: "blur(14px)",
          WebkitBackdropFilter: "blur(14px)",
          boxShadow: "0 24px 60px rgba(11, 63, 92, 0.28)",
          borderColor: "color-mix(in srgb, var(--meditrust-accent, #219E9A) 45%, transparent)",
        }}
      >
        <MDBox px={3} pt={4} pb={2} textAlign="center">
          <MDTypography variant="h4" fontWeight="bold" sx={{ color: "#0B4F6C" }}>
            Iniciar sesión
          </MDTypography>
          <MDTypography variant="body2" sx={{ color: "#3A6B80", mt: 0.5 }}>
            Accede a tu cuenta de Meditrust
          </MDTypography>
        </MDBox>
        <MDBox
          pt={1}
          pb={3}
          px={3}
          sx={{
            "& .MuiInputLabel-root": { color: "#3A6B80" },
            "& .MuiInputLabel-root.Mui-focused": { color: "#0E7490" },
            "& .MuiInputBase-input": { color: "#0B3B4D" },
            "& .MuiInput-underline:before": { borderBottomColor: "rgba(11, 79, 108, 0.35)" },
            "& .MuiInput-underline:hover:before": { borderBottomColor: "#0E7490" },
            "& .MuiInput-underline:after": { borderBottomColor: "#0E7490" },
          }}
        >
          <MDBox component="form" role="form" method="POST" onSubmit={submitHandler}>
            <MDBox mb={2}>
              <MDInput
                type="email"
                label="Correo Electrónico"
                fullWidth
                value={inputs.email}
                name="email"
                onChange={changeHandler}
                error={errors.emailError}
              />
            </MDBox>
            <MDBox mb={2}>
              <MDInput
                type="password"
                label="Contraseña"
                fullWidth
                name="password"
                value={inputs.password}
                onChange={changeHandler}
                error={errors.passwordError}
              />
            </MDBox>
            <MDBox display="flex" alignItems="center" ml={-1}>
              <Switch checked={rememberMe} onChange={handleSetRememberMe} />
              <MDTypography
                variant="button"
                fontWeight="regular"
                onClick={handleSetRememberMe}
                sx={{ cursor: "pointer", userSelect: "none", ml: -1, color: "#315F73" }}
              >
                &nbsp;&nbsp;Recordarme
              </MDTypography>
            </MDBox>
            <MDBox mt={3} mb={1}>
              <MDButton variant="gradient" color="info" fullWidth type="submit">
                Iniciar sesión
              </MDButton>
            </MDBox>
            {credentialsErros && (
              <MDTypography variant="caption" fontWeight="light" sx={{ color: "#B42318" }}>
                {credentialsErros}
              </MDTypography>
            )}
            <MDBox mt={3} mb={1} textAlign="center">
              <MDTypography variant="button" sx={{ color: "#315F73" }}>
                ¿Olvidaste tu contraseña?{" "}
                <MDTypography
                  component={Link}
                  to="/auth/forgot-password"
                  variant="button"
                  fontWeight="medium"
                  sx={{ color: "#0E7490" }}
                >
                  Restablécela aquí
                </MDTypography>
              </MDTypography>
            </MDBox>
            <MDBox mb={1} textAlign="center">
              <MDTypography variant="button" sx={{ color: "#315F73" }}>
                ¿No tienes cuenta?{" "}
                <MDTypography
                  component={Link}
                  to="/auth/register"
                  variant="button"
                  fontWeight="medium"
                  sx={{ color: "#0E7490" }}
                >
                  Regístrate
                </MDTypography>
              </MDTypography>
            </MDBox>
          </MDBox>
        </MDBox>
      </Card>
    </BasicLayoutLanding>
  );
}

export default Login;
