import { useContext } from "react";

import Card from "@mui/material/Card";
import Chip from "@mui/material/Chip";

import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import MDAvatar from "components/MDAvatar";
import { AuthContext } from "context";

const ROLE_LABELS = {
  embarazada: "Paciente",
  medico: "Médico",
  admin: "Administrador",
};

const getInitials = (name = "") => {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

function Header() {
  const { user } = useContext(AuthContext);
  const roleLabel = ROLE_LABELS[user?.role] || "Usuario";

  return (
    <Card sx={{ mb: 3 }}>
      <MDBox
        display="flex"
        flexDirection={{ xs: "column", sm: "row" }}
        alignItems={{ xs: "flex-start", sm: "center" }}
        p={3}
        sx={{ gap: 2 }}
      >
        <MDAvatar bgColor="info" size="lg" shadow="sm" sx={{ fontWeight: 600 }}>
          {getInitials(user?.name)}
        </MDAvatar>
        <MDBox flexGrow={1} minWidth={0}>
          <MDTypography variant="h5" fontWeight="bold" color="text">
            {user?.name || "Usuario"}
          </MDTypography>
          <MDTypography variant="body2" color="text" sx={{ wordBreak: "break-word" }}>
            {user?.email || "Sin correo registrado"}
          </MDTypography>
        </MDBox>
        <Chip label={roleLabel} color="info" size="small" sx={{ fontWeight: 600 }} />
      </MDBox>
    </Card>
  );
}

export default Header;
