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
import borders from "assets/theme-dark/base/borders";
import boxShadows from "assets/theme-dark/base/boxShadows";

const { background } = colors;
const { borderWidth, borderRadius } = borders;
const { md } = boxShadows;

// Mismo acento configurable que la navegación lateral.
const accentColor = `var(--meditrust-accent, ${colors.info.main})`;

const card = {
  styleOverrides: {
    root: {
      display: "flex",
      flexDirection: "column",
      position: "relative",
      minWidth: 0,
      wordWrap: "break-word",
      backgroundImage: "none",
      backgroundColor: background.card,
      backgroundClip: "border-box",
      border: `${borderWidth[1]} solid color-mix(in srgb, ${accentColor} 48%, transparent)`,
      borderRadius: borderRadius.xl,
      boxShadow: md,
      transition: "border-color 250ms ease, box-shadow 250ms ease",
      "&:hover": {
        borderColor: accentColor,
      },
    },
  },
};

export default card;
