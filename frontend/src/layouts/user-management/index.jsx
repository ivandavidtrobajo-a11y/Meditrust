import { useCallback, useEffect, useState } from "react";
import { authenticatedFetch } from "services/api-client";
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, Divider, Grid, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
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

const normalizeUser = (user = {}) => {
  const source = user?.attributes ? { ...user, ...user.attributes } : user;
  const id = source.id ?? source._id ?? source.uid ?? "";
  return {
    id: String(id),
    name: source.name ?? source.nombre ?? source.full_name ?? "",
    email: source.email ?? source.correo ?? "",
    role: String(source.role ?? source.rol ?? "").trim().toLowerCase(),
    isActive: (source.is_active ?? source.activo ?? source.active) !== false,
    createdAt: source.created_at ?? source.createdAt ?? source.registro ?? source.registration_date ?? null,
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

function StatCard({ icon, label, value, color }) {
  return (
    <Card>
      <CardContent sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 1.75, "&:last-child": { pb: 1.75 } }}>
        <Avatar sx={{ bgcolor: `${color}.main`, width: 42, height: 42 }}>{icon}</Avatar>
        <Box minWidth={0}>
          <Typography variant="h5" fontWeight={700} lineHeight={1.1}>{value}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap>{label}</Typography>
        </Box>
      </CardContent>
    </Card>
  );
}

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
          Cuando existan cuentas registradas aparecerán aquí con su correo, rol, estado y fecha de registro.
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
          subtitle="Consulta las cuentas registradas y administra su acceso."
          actions={
            <Button variant="outlined" startIcon={<RefreshOutlinedIcon />} onClick={loadUsers} disabled={loading}>
              Actualizar lista
            </Button>
          }
        />

        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {notice && <Alert severity="success" sx={{ mb: 2 }}>{notice}</Alert>}

        <Grid container spacing={2} sx={{ mb: 1 }}>
          <Grid item xs={6} md={3}>
            <StatCard icon={<ManageAccountsOutlinedIcon fontSize="small" />} label="Cuentas totales" value={total} color="primary" />
          </Grid>
          <Grid item xs={6} md={3}>
            <StatCard icon={<CheckCircleOutlineOutlinedIcon fontSize="small" />} label="Cuentas activas" value={activeCount} color="success" />
          </Grid>
          <Grid item xs={6} md={3}>
            <StatCard icon={<MedicalServicesOutlinedIcon fontSize="small" />} label="Médicos" value={doctorCount} color="info" />
          </Grid>
          <Grid item xs={6} md={3}>
            <StatCard icon={<PregnantWomanOutlinedIcon fontSize="small" />} label="Pacientes" value={patientCount} color="warning" />
          </Grid>
        </Grid>

        <Card sx={{ mt: 2 }}>
          <CardContent>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              justifyContent="space-between"
              alignItems={{ xs: "flex-start", sm: "center" }}
              spacing={1}
              mb={2}
            >
              <Box>
                <Typography variant="h6" fontWeight={700}>Cuentas registradas</Typography>
                <Typography variant="body2" color="text.secondary">
                  Usuario, correo, rol, estado y fecha de registro de cada cuenta.
                </Typography>
              </Box>
              <Chip label={`${total} ${total === 1 ? "cuenta" : "cuentas"}`} color="primary" variant="outlined" />
            </Stack>

            {loading ? (
              <Box display="flex" justifyContent="center" py={6}><CircularProgress /></Box>
            ) : users.length === 0 ? (
              emptyState
            ) : (
              <>
                <Box sx={{ display: { xs: "none", md: "block" } }}>
                  <TableContainer sx={{ overflowX: "auto" }}>
                    <Table>
                      <TableHead>
                        <TableRow>
                          <TableCell>Usuario</TableCell>
                          <TableCell>Correo</TableCell>
                          <TableCell>Rol</TableCell>
                          <TableCell>Estado</TableCell>
                          <TableCell>Registro</TableCell>
                          <TableCell align="right">Acciones</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {users.map((user) => (
                          <TableRow key={user.id} hover>
                            <TableCell>
                              <Stack direction="row" spacing={1.5} alignItems="center" minWidth={0}>
                                <Avatar sx={{ width: 34, height: 34, bgcolor: "primary.main", fontSize: 14 }}>
                                  {(user.name || user.email || "?").charAt(0).toUpperCase()}
                                </Avatar>
                                <Typography variant="body2" fontWeight={600} noWrap>
                                  {user.name || "Sin nombre"}
                                </Typography>
                              </Stack>
                            </TableCell>
                            <TableCell sx={{ overflowWrap: "anywhere" }}>{user.email || "—"}</TableCell>
                            <TableCell>
                              <Chip size="small" label={roleLabel(user.role)} color={roleColor(user.role)} />
                            </TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={user.isActive ? "Activa" : "Desactivada"}
                                color={user.isActive ? "success" : "default"}
                                variant={user.isActive ? "filled" : "outlined"}
                              />
                            </TableCell>
                            <TableCell sx={{ whiteSpace: "nowrap" }}>{formatDate(user.createdAt)}</TableCell>
                            <TableCell align="right">{renderActions(user)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Box>

                <Stack spacing={1.5} sx={{ display: { xs: "flex", md: "none" } }}>
                  {users.map((user) => (
                    <Card key={user.id} variant="outlined">
                      <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                          <Stack direction="row" spacing={1.25} alignItems="center" minWidth={0}>
                            <Avatar sx={{ width: 38, height: 38, bgcolor: "primary.main", fontSize: 15 }}>
                              {(user.name || user.email || "?").charAt(0).toUpperCase()}
                            </Avatar>
                            <Box minWidth={0}>
                              <Typography variant="body2" fontWeight={700} noWrap>
                                {user.name || "Sin nombre"}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere", display: "block" }}>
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
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
                          <Chip size="small" label={roleLabel(user.role)} color={roleColor(user.role)} />
                          <Typography variant="caption" color="text.secondary">
                            Registro: {formatDate(user.createdAt)}
                          </Typography>
                        </Stack>
                        <Box mt={1.5}>{renderActions(user, true)}</Box>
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
