/**
 * Demo controls: the role switcher in the header, the demo-account shortcuts on the
 * login page and "Reset demo". On unless NEXT_PUBLIC_DEMO_MODE=false. With the real
 * backend connected, set it to false: the controls disappear and sign-in is the only way in.
 */
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";
