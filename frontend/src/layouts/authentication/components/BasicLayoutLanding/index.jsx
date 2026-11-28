import PropTypes from "prop-types";

import Grid from "@mui/material/Grid";
import Icon from "@mui/material/Icon";

import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import PageLayout from "examples/LayoutContainers/PageLayout";
import Footer from "layouts/authentication/components/Footer";

import brandWhite from "assets/images/logo-ct.png";
import brandDark from "assets/images/logo-ct-dark.png";

const highlights = [
  {
    icon: "monitor_heart",
    text: "Seguimiento del embarazo y signos vitales en un solo lugar.",
  },
  {
    icon: "verified_user",
    text: "Capturas revisadas y validadas por tu médico.",
  },
  {
    icon: "history",
    text: "Historial clínico ordenado y disponible en todo momento.",
  },
];

function BasicLayout({ children }) {
  return (
    <PageLayout>
      <MDBox display="flex" minHeight="100vh" width="100%">
        <MDBox
          display={{ xs: "none", md: "flex" }}
          width="48%"
          flexDirection="column"
          justifyContent="space-between"
          p={{ md: 5, lg: 7 }}
          sx={{
            backgroundImage: ({ functions: { linearGradient }, palette: { gradients } }) =>
              linearGradient(gradients.info.main, gradients.dark.state),
            color: "white",
          }}
        >
          <MDBox display="flex" alignItems="center" sx={{ gap: 1.5 }}>
            <MDBox component="img" src={brandWhite} alt="Meditrust" width="2.5rem" />
            <MDTypography variant="h5" fontWeight="bold" color="white">
              Meditrust
            </MDTypography>
          </MDBox>

          <MDBox maxWidth="30rem">
            <MDTypography variant="h3" fontWeight="bold" color="white" mb={2}>
              Cuidado materno-fetal, conectado.
            </MDTypography>
            <MDTypography variant="body1" color="white" opacity={0.85} mb={4}>
              Centraliza el seguimiento de tu embarazo, las capturas de tu smartwatch y la
              revisión de tu médico en una sola plataforma.
            </MDTypography>
            <MDBox component="ul" sx={{ listStyle: "none", p: 0, m: 0 }}>
              {highlights.map((item) => (
                <MDBox
                  component="li"
                  key={item.text}
                  display="flex"
                  alignItems="flex-start"
                  mb={2}
                  sx={{ gap: 1.5 }}
                >
                  <Icon sx={{ mt: 0.25 }}>{item.icon}</Icon>
                  <MDTypography variant="body2" color="white" opacity={0.9}>
                    {item.text}
                  </MDTypography>
                </MDBox>
              ))}
            </MDBox>
          </MDBox>

          <MDTypography variant="caption" color="white" opacity={0.7}>
            Uso exclusivo para pacientes y personal médico autorizado.
          </MDTypography>
        </MDBox>

        <MDBox
          width={{ xs: "100%", md: "52%" }}
          display="flex"
          flexDirection="column"
          alignItems="center"
          px={{ xs: 2, sm: 4, lg: 8 }}
          py={4}
        >
          <MDBox
            width="100%"
            my="auto"
            display="flex"
            flexDirection="column"
            alignItems="center"
          >
            <MDBox
              display={{ xs: "flex", md: "none" }}
              alignItems="center"
              mb={3}
              sx={{ gap: 1 }}
            >
              <MDBox component="img" src={brandDark} alt="Meditrust" width="2rem" />
              <MDTypography variant="h5" fontWeight="bold" color="text">
                Meditrust
              </MDTypography>
            </MDBox>

            <Grid container justifyContent="center" width="100%">
              <Grid item xs={12} sm={10} md={11} lg={9} xl={7}>
                {children}
              </Grid>
            </Grid>
          </MDBox>

          <MDBox width="100%" mt={3}>
            <Footer />
          </MDBox>
        </MDBox>
      </MDBox>
    </PageLayout>
  );
}

BasicLayout.propTypes = {
  children: PropTypes.node.isRequired,
};

export default BasicLayout;
