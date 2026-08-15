/** Stylesheets have no meaning under jest -- the native runtime never loads them either.
 *  Mapped in package.json so importing `global.css` from the theme does not stop a render
 *  test from parsing. */
module.exports = {};
