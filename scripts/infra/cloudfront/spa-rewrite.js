// CloudFront viewer-request Function (cloudfront-js-2.0), attached to the default behavior of the production
// distribution (#862). Paths whose last segment has no file extension are served as /index.html, so every SPA page is a
// normal S3 response and the viewer-response headers Function (web-security-headers.mjs --function) runs on it.
// The promoted scopes (#723) have their own static page; this list must equal
// src/Quizymode.Web/seo/promoted-scopes.json (scripts/tests/spa-rewrite.test.mjs). After changing it, publish the
// Function (docs/infra/S3_CLOUDFRONT.md).
var LEGACY_CATEGORY_REDIRECTS = {
  '/categories/french': 'https://www.quizymode.com/categories/languages/french',
  '/categories/spanish': 'https://www.quizymode.com/categories/languages/spanish',
  '/categories/us-history': 'https://www.quizymode.com/categories/history/us-history'
};

var PROMOTED = {
  '/categories/exams/aws/aif-c01': true,
  '/categories/exams/anthropic/ccar-f': true
};

function handler(event) {
  var request = event.request;
  var uri = request.uri;
  var key = uri.charAt(uri.length - 1) === '/' ? uri.slice(0, -1) : uri;
  var destination = LEGACY_CATEGORY_REDIRECTS[key];
  if (typeof destination === 'string') {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: destination } }
    };
  }
  if (PROMOTED[key] === true) {
    request.uri = key + '/index.html';
    return request;
  }
  var last = uri.substring(uri.lastIndexOf('/') + 1);
  if (last.indexOf('.') === -1) {
    request.uri = '/index.html';
  }
  return request;
}
