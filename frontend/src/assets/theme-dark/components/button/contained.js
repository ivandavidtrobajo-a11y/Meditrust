/**
=========================================================
* Material Dashboard 2 React - v2.1.0
=========================================================

* Product Page: https://www.creative-tim.com/product/material-dashboard-react
* Copyright 2022 Creative Tim (https://www.creative-tim.com)

Coded by www.creative-tim.com

 =========================================================

* The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
*/

// Material Dashboard 2 React Base Styles
import colors from "assets/theme-dark/base/colors";
import typography from "assets/theme-dark/base/typography";

// Material Dashboard 2 React Helper Functions
import pxToRem from "assets/theme-dark/functions/pxToRem";

const { white, info, secondary, success, warning, error, light, dark } = colors;
const { size } = typography;

const contained = {
  base: {
    backgroundColor: white.main,
    minHeight: pxToRem(37),
    color: dark.main,
    padding: `${pxToRem(9)} ${pxToRem(24)}`,

    "&:hover": {
      backgroundColor: white.main,
    },

    "&:active, &:active:focus, &:active:hover": {
      opacity: 0.85,
    },

    "& .material-icon, .material-icons-round, svg": {
      fontSize: `${pxToRem(16)} !important`,
    },
  },

  small: {
    minHeight: pxToRem(29),
    padding: `${pxToRem(6)} ${pxToRem(18)}`,
    fontSize: size.xs,

    "& .material-icon, .material-icons-round, svg": {
      fontSize: `${pxToRem(12)} !important`,
    },
  },

  large: {
    minHeight: pxToRem(44),
    padding: `${pxToRem(12)} ${pxToRem(64)}`,
    fontSize: size.sm,

    "& .material-icon, .material-icons-round, svg": {
      fontSize: `${pxToRem(22)} !important`,
    },
  },

  primary: {
    backgroundColor: info.main,
    color: dark.focus,

    "&:hover": {
      backgroundColor: info.main,
    },

    "&:focus:not(:hover)": {
      backgroundColor: info.focus,
    },
  },

  secondary: {
    backgroundColor: secondary.main,
    color: dark.main,

    "&:hover": {
      backgroundColor: secondary.main,
    },

    "&:focus:not(:hover)": {
      backgroundColor: secondary.focus,
    },
  },

  info: {
    backgroundColor: info.main,
    color: dark.focus,

    "&:hover": {
      backgroundColor: info.focus,
    },

    "&:focus:not(:hover)": {
      backgroundColor: info.focus,
    },
  },

  success: {
    backgroundColor: success.main,
    color: dark.focus,

    "&:hover": {
      backgroundColor: success.focus,
    },

    "&:focus:not(:hover)": {
      backgroundColor: success.focus,
    },
  },

  warning: {
    backgroundColor: warning.main,
    color: dark.focus,

    "&:hover": {
      backgroundColor: warning.focus,
    },

    "&:focus:not(:hover)": {
      backgroundColor: warning.focus,
    },
  },

  error: {
    backgroundColor: error.main,
    color: dark.focus,

    "&:hover": {
      backgroundColor: error.focus,
    },

    "&:focus:not(:hover)": {
      backgroundColor: error.focus,
    },
  },

  light: {
    backgroundColor: light.main,
    color: dark.focus,

    "&:hover": {
      backgroundColor: light.focus,
    },

    "&:focus:not(:hover)": {
      backgroundColor: light.focus,
    },
  },

  dark: {
    backgroundColor: dark.main,
    color: white.main,

    "&:hover": {
      backgroundColor: dark.focus,
    },

    "&:focus:not(:hover)": {
      backgroundColor: dark.focus,
    },
  },
};

export default contained;
