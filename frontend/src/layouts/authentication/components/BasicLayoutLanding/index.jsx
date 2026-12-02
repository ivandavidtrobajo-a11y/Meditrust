import PropTypes from "prop-types";

import MDBox from "components/MDBox";
import PageLayout from "examples/LayoutContainers/PageLayout";
import Footer from "layouts/authentication/components/Footer";

function BasicLayout({ image, children }) {
  return (
    <PageLayout>
      <MDBox
        display="flex"
        flexDirection="column"
        minHeight="100vh"
        width="100%"
        sx={({ functions: { linearGradient, rgba }, palette: { gradients } }) => ({
          backgroundImage: image
            ? {
                xs: `linear-gradient(180deg, ${rgba(gradients.light.main, 0.45)}, ${rgba(
                  gradients.info.main,
                  0.28
                )}), url(${image})`,
                md: `linear-gradient(135deg, ${rgba(gradients.light.main, 0.08)}, ${rgba(
                  gradients.info.main,
                  0.16
                )}), url(${image})`,
              }
            : linearGradient(gradients.info.main, gradients.dark.state),
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundRepeat: "no-repeat",
          backgroundAttachment: { xs: "scroll", md: "fixed" },
        })}
      >
        <MDBox
          flex={1}
          display="flex"
          alignItems="center"
          justifyContent="center"
          px={{ xs: 2, sm: 3 }}
          pt={{ xs: 4, md: 16 }}
          pb={{ xs: 4, md: 2 }}
        >
          <MDBox width="100%" maxWidth={{ xs: "100%", sm: 400 }}>
            {children}
          </MDBox>
        </MDBox>

        <MDBox px={2} py={1} sx={{ "& footer": { textShadow: "0 1px 4px rgba(7, 59, 82, 0.65)" } }}>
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
