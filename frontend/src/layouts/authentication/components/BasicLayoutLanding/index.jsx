import PropTypes from "prop-types";

import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import PageLayout from "examples/LayoutContainers/PageLayout";
import Footer from "layouts/authentication/components/Footer";

import brandWhite from "assets/images/logo-ct.png";

function BasicLayout({ image, children }) {
  return (
    <PageLayout>
      <MDBox
        display="flex"
        flexDirection="column"
        minHeight="100vh"
        width="100%"
        sx={({ functions: { linearGradient, rgba }, palette: { gradients } }) => ({
          backgroundImage: {
            xs: image
              ? `${linearGradient(
                  rgba(gradients.dark.main, 0.6),
                  rgba(gradients.dark.state, 0.8)
                )}, url(${image})`
              : linearGradient(gradients.info.main, gradients.dark.state),
            md: image
              ? `${linearGradient(
                  rgba(gradients.dark.main, 0.42),
                  rgba(gradients.dark.state, 0.68)
                )}, url(${image})`
              : linearGradient(gradients.info.main, gradients.dark.state),
          },
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundRepeat: "no-repeat",
          backgroundAttachment: { xs: "scroll", md: "fixed" },
        })}
      >
        <MDBox
          display="flex"
          alignItems="center"
          px={{ xs: 2.5, md: 5 }}
          py={{ xs: 2, md: 3 }}
          sx={{ gap: 1.5 }}
        >
          <MDBox component="img" src={brandWhite} alt="Meditrust" width="2.25rem" />
          <MDTypography variant="h5" fontWeight="bold" color="white">
            Meditrust
          </MDTypography>
        </MDBox>

        <MDBox
          flex={1}
          display="flex"
          alignItems="center"
          justifyContent="center"
          px={{ xs: 2, sm: 3 }}
          py={{ xs: 2, md: 4 }}
        >
          <MDBox width="100%" maxWidth={{ xs: "100%", sm: 460 }}>
            {children}
          </MDBox>
        </MDBox>

        <MDBox px={2} py={1} sx={{ backgroundColor: "rgba(0, 0, 0, 0.28)" }}>
          <Footer light />
        </MDBox>
      </MDBox>
    </PageLayout>
  );
}

BasicLayout.defaultProps = {
  image: "",
};

BasicLayout.propTypes = {
  image: PropTypes.string,
  children: PropTypes.node.isRequired,
};

export default BasicLayout;
