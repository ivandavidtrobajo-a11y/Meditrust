
import { forwardRef } from "react";

// prop-types is a library for typechecking of props.
import PropTypes from "prop-types";

// @mui material components
import MenuItem from "@mui/material/MenuItem";

// Material Dashboard 2 React components
import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";

// custom styles for the NotificationItem
import menuItem from "examples/Items/NotificationItem/styles";

const NotificationItem = forwardRef(({ icon, title, description, dateTime, sx, ...rest }, ref) => (
  <MenuItem {...rest} ref={ref} sx={[(theme) => menuItem(theme), sx].filter(Boolean)}>
    <MDBox py={0.5} display="flex" alignItems="flex-start" lineHeight={1} width="100%">
      <MDTypography variant="body1" color="secondary" lineHeight={0.75} sx={{ mt: 0.25 }}>
        {icon}
      </MDTypography>
      <MDBox sx={{ ml: 1, minWidth: 0 }}>
        <MDTypography variant="button" fontWeight="regular" display="block">
          {title}
        </MDTypography>
        {description && (
          <MDTypography variant="caption" color="text" display="block" sx={{ mt: 0.25, whiteSpace: "normal" }}>
            {description}
          </MDTypography>
        )}
        {dateTime && (
          <MDTypography variant="caption" color="text" display="block" sx={{ mt: 0.25 }}>
            {dateTime}
          </MDTypography>
        )}
      </MDBox>
    </MDBox>
  </MenuItem>
));

// Typechecking props for the NotificationItem
NotificationItem.propTypes = {
  icon: PropTypes.node.isRequired,
  title: PropTypes.string.isRequired,
  description: PropTypes.string,
  dateTime: PropTypes.string,
  sx: PropTypes.oneOfType([PropTypes.object, PropTypes.func, PropTypes.array]),
};

NotificationItem.defaultProps = {
  description: "",
  dateTime: "",
};

export default NotificationItem;
