import { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import { authenticatedFetch } from "services/api-client";
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, Divider, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import PersonAddAlt1OutlinedIcon from "@mui/icons-material/PersonAddAlt1Outlined";
import RefreshOutlinedIcon from "@mui/icons-material/Refresh";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ManageAccountsOutlinedIcon from "@mui/icons-material/ManageAccountsOutlined";
import MedicalServicesOutlinedIcon from "@mui/icons-material/MedicalServicesOutlined";
import PregnantWomanOutlinedIcon from "@mui/icons-material/PregnantWomanOutlined";
import CheckCircleOutlineOutlinedIcon from "@mui/icons-material/CheckCircleOutlineOutlined";
import DashboardLayout from "examples/LayoutContainers/DashboardLayout";
import DashboardNavbar from "examples/Navbars/DashboardNavbar";
import Footer from "examples/Footer";
import PageHeader from "components/PageHeader";

const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";

async function api(path, options = {}) {
  const response = await authenticatedFetch(`${API_BASE}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || body.message || `Error HTTP ${response.status}`);
  return body;
}

const ROLE_META = {
  admin: { label: "Administrador", color: "secondary" },
  medico: { label: "Médico", color: "info" },
  embarazada: { label: "Paciente", color: "success" },
};

const roleLabel = (role) => ROLE_META[role]?.label || role || "Sin rol";
const roleColor = (role) => ROLE_META[role]?.color || "default";

const normalizeRelationship = (link = {}) => ({
  id: String(link.id ?? link._id ?? link.user_id ?? link.assignment_id ?? ""),
  name: link.name ?? link.nombre ?? "",
  email: link.email ?? link.correo ?? "",
  role: String(link.role ?? link.rol ?? "").trim().toLowerCase(),
  linkedAt: link.linked_at ?? link.linkedAt ?? null,
});

const normalizeUser = (user = {}) => {
  const source = user?.attributes ? { ...user, ...user.attributes } : user;
  const id = source.id ?? source._id ?? source.uid ?? "";
  const relationships = Array.isArray(source.relationships)
    ? source.relationships.map(normalizeRelationship)
    : [];
  return {
    id: String(id),
    name: source.name ?? source.nombre ?? source.full_name ?? "",
    email: source.email ?? source.correo ?? "",
    role: String(source.role ?? source.rol ?? "").trim().toLowerCase(),
    isActive: (source.is_active ?? source.activo ?? source.active) !== false,
    createdAt: source.created_at ?? source.createdAt ?? source.registro ?? source.registration_date ?? null,
    relationships,
  };
};

const parseUsers = (result) => {
  let raw = result;
  if (!Array.isArray(raw)) {
    raw = result?.users ?? result?.usuarios ?? result?.data?.users ?? result?.data ?? [];
  }
  return Array.isArray(raw) ? raw.map(normalizeUser) : [];
};

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" });
};

const headCellSx = {
  fontSize: "0.8rem",
  fontWeight: 700,
  letterSpacing: "0.05em",
  textTransform: "uppercase",
  color: "text.secondary",
  whiteSpace: "nowrap",
  py: 1.75,
  borderBottom: "1px solid",
  borderColor: "divider",
};

const bodyCellSx = {
  fontSize: "0.95rem",
  py: 2,
  verticalAlign: "top",
  borderBottom: "1px solid",
  borderColor: "divider",
};

const RELATION_META = {
  medico: { icon: <MedicalServicesOutlinedIcon />, color: "info", prefix: "Dr." },
  embarazada: { icon: <PregnantWomanOutlinedIcon />, color: "success", prefix: "Pac." },
};

function Relationships({ links = [] }) {
  if (!links.length) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ fontStyle: "italic" }}>
        Sin vínculos
      </Typography>
    );
  }

  return (
    <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
      {links.map((link) => {
        const meta = RELATION_META[link.role] || {};
        const label = link.name || link.email || "Cuenta";
        return (
          <Tooltip
            key={`${link.id}-${link.linkedAt || ""}`}
            title={[link.name, link.email].filter(Boolean).join(" · ") || label}
          >
            <Chip
              size="small"
              icon={meta.icon}
              label={meta.prefix ? `${meta.prefix} ${label}` : label}
              color={meta.color || "default"}
              variant="outlined"
              sx={{ fontSize: "0.8rem", fontWeight: 600, maxWidth: 240 }}
            />
          </Tooltip>
        );
      })}
    </Stack>
  );
}

Relationships.propTypes = {
  links: PropTypes.arrayOf(PropTypes.object),
};

export default function UserManagement() {
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [editingUser, setEditingUser] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", email: "" });
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [busyUserId, setBusyUserId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api("/admin/users");
      setUsers(parseUsers(result));
    } catch (err) {
      setError(err.message || "No se pudieron cargar las cuentas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const createDoctor = async (event) => {
    event.preventDefault();
    setCreating(true);
    setError("");
    setNotice("");
    try {
      const result = await api("/admin/doctors", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setNotice(result.message || "Cuenta médica creada.");
      setForm({ name: "", email: "", password: "" });
      await loadUsers();
    } catch (err) {
      setError(err.message || "No se pudo crear la cuenta médica.");
    } finally {
      setCreating(false);
    }
  };

  const openEdit = async (user) => {
    setError("");
    setNotice("");
    try {
      const result = await api(`/admin/users/${user.id}`);
      const detail = normalizeUser(result.user || result);
      setEditingUser(detail);
      setEditForm({ name: detail.name || "", email: detail.email || "" });
    } catch (err) {
      setError(err.message || "No se pudieron consultar los detalles de la cuenta.");
    }
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    if (!editingUser) return;
    setSavingEdit(true);
    setError("");
    setNotice("");
    try {
      const result = await api(`/admin/users/${editingUser.id}`, {
        method: "PATCH",
        body: JSON.stringify(editForm),
      });
      setNotice(result.message || "Cuenta actualizada.");
      setEditingUser(null);
      await loadUsers();
    } catch (err) {
      setError(err.message || "No se pudo actualizar la cuenta.");
    } finally {
      setSavingEdit(false);
    }
  };

  const changeStatus = async (user) => {
    const nextStatus = !user.isActive;
    const action = nextStatus ? "reactivar" : "desactivar";
    const confirmation = window.confirm(
      `¿Confirmas que deseas ${action} la cuenta de ${user.name || user.email}?${nextStatus ? "" : " La persona perderá el acceso, pero sus datos se conservarán."}`
    );
    if (!confirmation) return;

    setBusyUserId(user.id);
    setError("");
    setNotice("");
    try {
      const result = await api(`/admin/users/${user.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: nextStatus }),
      });
      setNotice(result.message || "Estado de cuenta actualizado.");
      await loadUsers();
    } catch (err) {
      setError(err.message || "No se pudo cambiar el estado de la cuenta.");
    } finally {
      setBusyUserId("");
    }
  };

  const total = users.length;
  const activeCount = users.filter((user) => user.isActive).length;
  const doctorCount = users.filter((user) => user.role === "medico").length;
  const patientCount = users.filter((user) => user.role === "embarazada").length;

  const summary = [
    { icon: <ManageAccountsOutlinedIcon fontSize="small" />, label: "Cuentas", value: total, color: "primary" },
    { icon: <CheckCircleOutlineOutlinedIcon fontSize="small" />, label: "Activas", value: activeCount, color: "success" },
    { icon: <MedicalServicesOutlinedIcon fontSize="small" />, label: "Médicos", value: doctorCount, color: "info" },
    { icon: <PregnantWomanOutlinedIcon fontSize="small" />, label: "Pacientes", value: patientCount, color: "warning" },
  ];

  const renderActions = (user, fullWidth = false) => (
    <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
      <Button
        size="small"
        variant={fullWidth ? "outlined" : "text"}
        startIcon={<EditOutlinedIcon />}
        onClick={() => openEdit(user)}
        fullWidth={fullWidth}
      >
        Editar
      </Button>
      <Button
        size="small"
        variant={fullWidth ? "outlined" : "text"}
        color={user.isActive ? "error" : "success"}
        disabled={busyUserId === user.id}
        onClick={() => changeStatus(user)}
        fullWidth={fullWidth}
      >
        {busyUserId === user.id ? "..." : user.isActive ? "Desactivar" : "Reactivar"}
      </Button>
    </Stack>
  );

  const emptyState = (
    <Stack alignItems="center" spacing={1.5} py={5} textAlign="center">
      <Avatar sx={{ bgcolor: "action.hover", color: "text.secondary", width: 52, height: 52 }}>
        <ManageAccountsOutlinedIcon />
      </Avatar>
      <Box>
        <Typography fontWeight={700}>No hay cuentas para mostrar</Typography>
        <Typography variant="body2" color="text.secondary">
          Cuando existan cuentas registradas aparecerán aquí con su correo, rol, estado y vínculos.
        </Typography>
      </Box>
      <Button variant="outlined" startIcon={<RefreshOutlinedIcon />} onClick={loadUsers} disabled={loading}>
        Volver a intentar
      </Button>
    </Stack>
  );

  return (
    <DashboardLayout>
      <DashboardNavbar />
      <Box py={3}>
        <PageHeader
          icon={<ManageAccountsOutlinedIcon />}
          title="Gestión de usuarios"
          subtitle="Consulta las cuentas registradas, sus vínculos clínicos y administra su acceso."
          actions={
            <Button variant="outlined" startIcon={<RefreshOutlinedIcon />} onClick={loadUsers} disabled={loading}>
              Actualizar lista
            </Button>
          }
        />

        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {notice && <Alert severity="success" sx={{ mb: 2 }}>{notice}</Alert>}

        <Card sx={{ mt: 1 }}>
          <CardContent sx={{ p: { xs: 2, md: 3 }, "&:last-child": { pb: { xs: 2, md: 3 } } }}>
            <Stack
              direction={{ xs: "column", md: "row" }}
              justifyContent="space-between"
              alignItems={{ xs: "flex-start", md: "center" }}
              spacing={1.5}
              mb={2}
            >
              <Box>
                <Typography variant="h5" fontWeight={700}>Cuentas registradas</Typography>
                <Typography variant="body2" color="text.secondary">
                  Un vínculo activo por cada médico o paciente asociado a la cuenta.
                </Typography>
              </Box>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                {summary.map((item) => (
                  <Chip
                    key={item.label}
                    icon={item.icon}
                    label={`${item.label}: ${item.value}`}
                    color={item.color}
                    variant="outlined"
                    sx={{ fontWeight: 700 }}
                  />
                ))}
              </Stack>
            </Stack>

            {loading ? (
              <Box display="flex" justifyContent="center" py={8}><CircularProgress /></Box>
            ) : users.length === 0 ? (
              emptyState
            ) : (
              <>
                <Box sx={{ display: { xs: "none", lg: "block" } }}>
                  <TableContainer>
                    <Table sx={{ width: "100%", tableLayout: "fixed" }}>
                      <TableHead>
                        <TableRow>
                          <TableCell sx={{ ...headCellSx, width: "32%" }}>Cuenta</TableCell>
                          <TableCell sx={{ ...headCellSx, width: "36%" }}>Vínculos</TableCell>
                          <TableCell sx={{ ...headCellSx, width: "12%" }}>Estado</TableCell>
                          <TableCell sx={{ ...headCellSx, width: "20%", textAlign: "right" }}>Acciones</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {users.map((user) => (
                          <TableRow key={user.id} hover>
                            <TableCell sx={bodyCellSx}>
                              <Stack direction="row" spacing={1.5} alignItems="flex-start" minWidth={0}>
                                <Avatar sx={{ width: 38, height: 38, bgcolor: "primary.main", fontSize: 15, fontWeight: 700 }}>
                                  {(user.name || user.email || "?").charAt(0).toUpperCase()}
                                </Avatar>
                                <Box minWidth={0} flex={1}>
                                  <Typography variant="body1" fontWeight={700} noWrap>
                                    {user.name || "Sin nombre"}
                                  </Typography>
                                  <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                                    {user.email || "Sin correo"}
                                  </Typography>
                                  <Stack direction="row" spacing={0.75} alignItems="center" mt={0.75} flexWrap="wrap" useFlexGap>
                                    <Chip size="small" label={roleLabel(user.role)} color={roleColor(user.role)} />
                                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
                                      Registro: {formatDate(user.createdAt)}
                                    </Typography>
                                  </Stack>
                                </Box>
                              </Stack>
                            </TableCell>
                            <TableCell sx={{ ...bodyCellSx, pr: 2 }}>
                              <Relationships links={user.relationships} />
                            </TableCell>
                            <TableCell sx={bodyCellSx}>
                              <Chip
                                size="small"
                                label={user.isActive ? "Activa" : "Desactivada"}
                                color={user.isActive ? "success" : "default"}
                                variant={user.isActive ? "filled" : "outlined"}
                              />
                            </TableCell>
                            <TableCell align="right" sx={bodyCellSx}>{renderActions(user)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Box>

                <Stack spacing={1.5} sx={{ display: { xs: "flex", lg: "none" } }}>
                  {users.map((user) => (
                    <Card key={user.id} variant="outlined" sx={{ borderRadius: 3 }}>
                      <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                          <Stack direction="row" spacing={1.25} alignItems="center" minWidth={0}>
                            <Avatar sx={{ width: 40, height: 40, bgcolor: "primary.main", fontSize: 16, fontWeight: 700 }}>
                              {(user.name || user.email || "?").charAt(0).toUpperCase()}
                            </Avatar>
                            <Box minWidth={0}>
                              <Typography variant="body1" fontWeight={700} noWrap>
                                {user.name || "Sin nombre"}
                              </Typography>
                              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere", display: "block" }}>
                                {user.email || "Sin correo"}
                              </Typography>
                            </Box>
                          </Stack>
                          <Chip
                            size="small"
                            label={user.isActive ? "Activa" : "Desactivada"}
                            color={user.isActive ? "success" : "default"}
                            variant={user.isActive ? "filled" : "outlined"}
                          />
                        </Stack>
                        <Divider sx={{ my: 1.5 }} />
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" mb={1.5}>
                          <Chip size="small" label={roleLabel(user.role)} color={roleColor(user.role)} />
                          <Typography variant="body2" color="text.secondary">
                            Registro: {formatDate(user.createdAt)}
                          </Typography>
                        </Stack>
                        <Typography variant="caption" fontWeight={700} color="text.secondary" textTransform="uppercase">
                          Vínculos
                        </Typography>
                        <Box mt={0.75}>
                          <Relationships links={user.relationships} />
                        </Box>
                        <Box mt={2}>{renderActions(user, true)}</Box>
                      </CardContent>
                    </Card>
                  ))}
                </Stack>
              </>
            )}
          </CardContent>
        </Card>

        <Card sx={{ mt: 3 }}>
          <CardContent>
            <Stack direction="row" spacing={1.5} alignItems="center" mb={1}>
              <Avatar sx={{ bgcolor: "info.main", width: 40, height: 40 }}>
                <PersonAddAlt1OutlinedIcon fontSize="small" />
              </Avatar>
              <Box>
                <Typography variant="h6" fontWeight={700}>Registrar médico</Typography>
                <Typography variant="body2" color="text.secondary">
                  El rol médico se asigna exclusivamente desde esta sección.
                </Typography>
              </Box>
            </Stack>
            <Typography variant="body2" color="text.secondary" mb={2}>
              Comparte la contraseña inicial por un canal seguro. La persona podrá iniciar sesión con su correo.
            </Typography>
            <Box component="form" onSubmit={createDoctor} sx={{ maxWidth: { xs: "100%", md: 560 } }}>
              <TextField fullWidth required label="Nombre completo" value={form.name}
                onChange={(e) => setForm((v) => ({ ...v, name: e.target.value }))} inputProps={{ maxLength: 120 }} sx={{ mb: 2 }} />
              <TextField fullWidth required type="email" label="Correo electrónico" value={form.email}
                onChange={(e) => setForm((v) => ({ ...v, email: e.target.value }))} sx={{ mb: 2 }} />
              <TextField fullWidth required type="password" label="Contraseña inicial (mínimo 8 caracteres)" value={form.password}
                onChange={(e) => setForm((v) => ({ ...v, password: e.target.value }))} inputProps={{ minLength: 8, maxLength: 128 }} sx={{ mb: 2 }} />
              <Button type="submit" variant="contained" startIcon={<PersonAddAlt1OutlinedIcon />} disabled={creating}>
                {creating ? "Creando cuenta..." : "Crear cuenta médica"}
              </Button>
            </Box>
          </CardContent>
        </Card>
      </Box>

      <Dialog open={Boolean(editingUser)} onClose={() => !savingEdit && setEditingUser(null)} fullWidth maxWidth="sm">
        <Box component="form" onSubmit={saveEdit}>
          <DialogTitle>Editar cuenta</DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" mb={2}>
              Se modificarán únicamente el nombre y el correo. El rol no se puede cambiar desde esta operación.
            </Typography>
            <TextField fullWidth required autoFocus label="Nombre completo" value={editForm.name}
              onChange={(e) => setEditForm((v) => ({ ...v, name: e.target.value }))} inputProps={{ minLength: 2, maxLength: 120 }} sx={{ mb: 2, mt: 1 }} />
            <TextField fullWidth required type="email" label="Correo electrónico" value={editForm.email}
              onChange={(e) => setEditForm((v) => ({ ...v, email: e.target.value }))} />
            {editingUser && (
              <Box mt={2.5}>
                <Typography variant="caption" fontWeight={700} color="text.secondary" textTransform="uppercase">
                  Vínculos activos
                </Typography>
                <Box mt={0.75}>
                  <Relationships links={editingUser.relationships} />
                </Box>
              </Box>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setEditingUser(null)} disabled={savingEdit}>Cancelar</Button>
            <Button type="submit" variant="contained" disabled={savingEdit}>
              {savingEdit ? "Guardando..." : "Guardar cambios"}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Footer />
    </DashboardLayout>
  );
}
