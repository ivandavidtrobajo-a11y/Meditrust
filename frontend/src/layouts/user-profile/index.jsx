import { useContext, useState } from "react";

import {
  Alert,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  Grid,
  Stack,
  TextField,
  Typography,
} from "@mui/material";

import MDBox from "components/MDBox";
import DashboardLayout from "examples/LayoutContainers/DashboardLayout";
import DashboardNavbar from "examples/Navbars/DashboardNavbar";
import Footer from "examples/Footer";
import Header from "layouts/user-profile/Header";
import PageHeader from "components/PageHeader";

import AuthService from "services/auth-service";
import { AuthContext } from "context";

const ROLE_LABELS = {
  embarazada: "Paciente",
  medico: "Médico",
  admin: "Administrador",
};

const UserProfile = () => {
  const { user } = useContext(AuthContext);
  const [passwords, setPasswords] = useState({ newPassword: "", confirmPassword: "" });
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState({ type: "", message: "" });
  const [saving, setSaving] = useState(false);

  const changeHandler = (event) => {
    setPasswords((previous) => ({ ...previous, [event.target.name]: event.target.value }));
    setErrors((previous) => ({ ...previous, [event.target.name]: "" }));
    setStatus({ type: "", message: "" });
  };

  const submitHandler = async (event) => {
    event.preventDefault();

    const nextErrors = {};
    if (passwords.newPassword.length < 8) {
      nextErrors.newPassword = "La contraseña debe tener al menos 8 caracteres.";
    }
    if (passwords.newPassword !== passwords.confirmPassword) {
      nextErrors.confirmPassword = "Las contraseñas no coinciden.";
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setSaving(true);
    setStatus({ type: "", message: "" });

    try {
      const payload = {
        data: {
          type: "profile",
          attributes: {
            name: user?.name || "",
            email: user?.email || "",
            newPassword: passwords.newPassword,
            confirmPassword: passwords.confirmPassword,
          },
        },
      };
      await AuthService.updateProfile(JSON.stringify(payload));
      setPasswords({ newPassword: "", confirmPassword: "" });
      setStatus({ type: "success", message: "Contraseña actualizada correctamente." });
    } catch (error) {
      setStatus({
        type: "error",
        message: error?.detail || error?.message || "No se pudo actualizar la contraseña.",
      });
    } finally {
      setSaving(false);
    }
  };

  const rows = [
    { label: "Nombre completo", value: user?.name || "No registrado" },
    { label: "Correo electrónico", value: user?.email || "No registrado" },
    { label: "Rol", value: ROLE_LABELS[user?.role] || "Usuario" },
    { label: "Estado de la cuenta", value: "Activa" },
  ];

  return (
    <DashboardLayout>
      <DashboardNavbar />
      <PageHeader
        title="Mi perfil"
        subtitle="Consulta los datos de tu cuenta y actualiza tu contraseña."
      />
      <Header />

      <Grid container spacing={3}>
        <Grid item xs={12} lg={7}>
          <Card>
            <CardContent>
              <Typography variant="h6" fontWeight={700}>
                Datos de la cuenta
              </Typography>
              <Typography variant="body2" color="text.secondary" mb={2}>
                Esta información identifica tu cuenta en Meditrust.
              </Typography>
              <Divider />
              <Stack divider={<Divider flexItem />}>
                {rows.map((row) => (
                  <Stack
                    key={row.label}
                    direction={{ xs: "column", sm: "row" }}
                    spacing={0.5}
                    py={1.5}
                  >
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{ minWidth: 180, fontWeight: 600 }}
                    >
                      {row.label}
                    </Typography>
                    <Typography
                      variant="body2"
                      color="text.primary"
                      sx={{ wordBreak: "break-word" }}
                    >
                      {row.value}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
              <Alert severity="info" sx={{ mt: 2 }}>
                Para cambiar tu nombre o correo electrónico, contacta a un administrador.
              </Alert>
            </CardContent>
          </Card>
        </Grid>

        <Grid item xs={12} lg={5}>
          <Card>
            <CardContent>
              <Typography variant="h6" fontWeight={700}>
                Cambiar contraseña
              </Typography>
              <Typography variant="body2" color="text.secondary" mb={2}>
                Usa al menos 8 caracteres.
              </Typography>

              <MDBox component="form" onSubmit={submitHandler} noValidate>
                <Stack spacing={2}>
                  <TextField
                    label="Nueva contraseña"
                    type="password"
                    name="newPassword"
                    value={passwords.newPassword}
                    onChange={changeHandler}
                    error={Boolean(errors.newPassword)}
                    helperText={errors.newPassword}
                    fullWidth
                    autoComplete="new-password"
                  />
                  <TextField
                    label="Confirmar contraseña"
                    type="password"
                    name="confirmPassword"
                    value={passwords.confirmPassword}
                    onChange={changeHandler}
                    error={Boolean(errors.confirmPassword)}
                    helperText={errors.confirmPassword}
                    fullWidth
                    autoComplete="new-password"
                  />

                  {status.message && <Alert severity={status.type}>{status.message}</Alert>}

                  <Button
                    type="submit"
                    variant="contained"
                    color="info"
                    disabled={saving}
                    startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}
                  >
                    {saving ? "Guardando..." : "Actualizar contraseña"}
                  </Button>
                </Stack>
              </MDBox>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Footer />
    </DashboardLayout>
  );
};

export default UserProfile;
