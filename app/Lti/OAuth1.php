<?php

namespace App\Lti;

/** The HMAC-SHA1 signature that LTI 1.1 uses (RFC 5849, without a token). */
final class OAuth1
{
    /**
     * Everything a signed form needs.
     *
     * @param  array<string, string>  $params
     * @return array<string, string>
     */
    public static function signed(string $method, string $url, array $params, string $key, #[\SensitiveParameter] string $secret): array
    {
        $params += [
            'oauth_version' => '1.0',
            'oauth_nonce' => bin2hex(random_bytes(16)),
            'oauth_timestamp' => (string) now()->timestamp,
            'oauth_consumer_key' => $key,
            'oauth_signature_method' => 'HMAC-SHA1',
            'oauth_callback' => 'about:blank',
        ];

        return $params + ['oauth_signature' => self::signature($method, $url, $params, $secret)];
    }

    /** @param array<string, string> $params */
    public static function signature(string $method, string $url, array $params, #[\SensitiveParameter] string $secret): string
    {
        return base64_encode(hash_hmac('sha1', self::baseString($method, $url, $params), rawurlencode($secret).'&', true));
    }

    /** @param array<string, string> $params */
    public static function baseString(string $method, string $url, array $params): string
    {
        $parts = parse_url($url);
        $scheme = strtolower($parts['scheme'] ?? '');
        $port = $parts['port'] ?? null;
        $port = $port === null || [$scheme, $port] === ['http', 80] || [$scheme, $port] === ['https', 443] ? '' : ":{$port}";
        $pairs = [];

        foreach (array_filter(explode('&', $parts['query'] ?? ''), fn (string $pair) => $pair !== '') as $pair) {
            [$name, $value] = array_pad(explode('=', $pair, 2), 2, '');
            $pairs[] = rawurlencode(urldecode($name)).'='.rawurlencode(urldecode($value));
        }

        foreach ($params as $name => $value) {
            $pairs[] = rawurlencode($name).'='.rawurlencode($value);
        }

        // By name, then by value. "=" sorts after "-", "." and digits, so compare the two halves apart.
        usort($pairs, fn (string $a, string $b) => explode('=', $a, 2) <=> explode('=', $b, 2));

        return implode('&', array_map(rawurlencode(...), [
            strtoupper($method),
            $scheme.'://'.strtolower($parts['host'] ?? '').$port.($parts['path'] ?? '/'),
            implode('&', $pairs),
        ]));
    }
}
