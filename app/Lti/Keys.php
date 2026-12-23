<?php

namespace App\Lti;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/** The key pair that proves an LTI 1.3 message comes from this site. Made on first use and kept encrypted on the server. */
final class Keys
{
    private const FILE = 'lti/key';

    /** @param array<string, mixed> $claims */
    public static function sign(array $claims): string
    {
        $key = self::pair();
        $body = self::encode(json_encode(['typ' => 'JWT', 'alg' => 'RS256', 'kid' => $key['kid']], JSON_THROW_ON_ERROR))
            .'.'.self::encode(json_encode($claims, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES));

        openssl_sign($body, $signature, $key['private'], OPENSSL_ALGO_SHA256) || throw new RuntimeException('The LTI message could not be signed.');

        return $body.'.'.self::encode($signature);
    }

    /**
     * What a tool signed with its own key, or null. Always RS256: a message must not choose a weaker way for itself.
     *
     * @return ?array<string, mixed>
     */
    public static function read(string $message, string $publicKey): ?array
    {
        [$head, $claims, $signature] = array_pad(explode('.', $message), 3, '');

        return (self::json($head)['alg'] ?? null) === 'RS256'
            && openssl_verify("{$head}.{$claims}", self::decode($signature), $publicKey, OPENSSL_ALGO_SHA256) === 1
                ? self::json($claims) : null;
    }

    /** Who a message says it is from, to find the key to check it with. Nothing is proved yet. */
    public static function issuerOf(string $message): ?string
    {
        $issuer = self::json(explode('.', $message)[1] ?? '')['iss'] ?? null;

        return is_string($issuer) ? $issuer : null;
    }

    /** Whether this is a key that read() can check with. */
    public static function isPublicKey(string $pem): bool
    {
        $key = str_starts_with(trim($pem), '-----BEGIN PUBLIC KEY-----') ? openssl_pkey_get_public($pem) : false;
        $facts = $key ? openssl_pkey_get_details($key) : [];

        return ($facts['type'] ?? null) === OPENSSL_KEYTYPE_RSA && $facts['bits'] >= 2048;
    }

    /** @return array{keys: list<array<string, string>>} the public half, for tools to check with */
    public static function published(): array
    {
        $key = self::pair();
        $rsa = openssl_pkey_get_details(openssl_pkey_get_private($key['private']))['rsa'];

        return ['keys' => [['kty' => 'RSA', 'alg' => 'RS256', 'use' => 'sig', 'kid' => $key['kid'], 'n' => self::encode($rsa['n']), 'e' => self::encode($rsa['e'])]]];
    }

    /** @return array{kid: string, private: string} */
    private static function pair(): array
    {
        $disk = Storage::disk('local');

        if (! $disk->exists(self::FILE)) {
            // Two first launches at once must not make two keys.
            Cache::lock('lti-key', 30)->block(20, fn () => $disk->exists(self::FILE) || $disk->put(self::FILE, self::create()));
        }

        return json_decode(Crypt::decryptString($disk->get(self::FILE)), true, flags: JSON_THROW_ON_ERROR);
    }

    private static function create(): string
    {
        // Our own small config file: without one, PHP on Windows cannot make keys.
        $options = ['config' => __DIR__.'/openssl.cnf', 'private_key_type' => OPENSSL_KEYTYPE_RSA, 'private_key_bits' => 2048];
        $made = openssl_pkey_new($options);

        if ($made === false || ! openssl_pkey_export($made, $private, null, $options)) {
            throw new RuntimeException('The LTI key could not be made: '.openssl_error_string());
        }

        return Crypt::encryptString(json_encode(['kid' => bin2hex(random_bytes(8)), 'private' => $private], JSON_THROW_ON_ERROR));
    }

    /** @return ?array<string, mixed> */
    private static function json(string $part): ?array
    {
        $value = json_decode(self::decode($part), true);

        return is_array($value) ? $value : null;
    }

    private static function decode(string $value): string
    {
        return (string) base64_decode(strtr($value, '-_', '+/'), true);
    }

    private static function encode(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }
}
