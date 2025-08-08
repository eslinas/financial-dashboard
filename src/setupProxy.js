const { createProxyMiddleware } = require("http-proxy-middleware");

module.exports = function (app) {
  // FRED API
  app.use(
    "/fred",
    createProxyMiddleware({
      target: "https://api.stlouisfed.org/fred", // include /fred in base
      changeOrigin: true,
      pathRewrite: { "^/fred": "/fred" }, // strip /fred from request
    })
  );

  // Stooq CSV
  app.use(
    "/stooq",
    createProxyMiddleware({
      target: "https://stooq.com",
      changeOrigin: true,
      pathRewrite: { "^/stooq": "" },
    })
  );
};
