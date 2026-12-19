import { getAuthToken } from "./api-client";

const AI_API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";

export const fetchDashboardData = async () => {
  try {
    const token = getAuthToken();
    const response = await fetch(`${AI_API_BASE}/dashboard`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      throw new Error(`No se pudieron cargar los datos del panel (HTTP ${response.status}).`);
    }
    return await response.json();
  } catch (error) {
    console.error("Error fetching dashboard data:", error);
    return null;
  }
};
