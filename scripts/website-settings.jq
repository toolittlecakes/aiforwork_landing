# Object Storage only applies replaceKeyPrefixWith when the matched prefix is nonempty.
{
  index: "index.html",
  routingRules: [
    "abcdefghijklmnopqrstuvwxyz0123456789" | split("")[] as $first | {
      condition: {httpErrorCodeReturnedEquals: "404", keyPrefixEquals: $first},
      redirect: {
        protocol: "PROTOCOL_HTTPS",
        hostname: "pay.aiforwork.courses",
        replaceKeyPrefixWith: ("promo-links/" + $first),
        httpRedirectCode: "302"
      }
    }
  ]
}
