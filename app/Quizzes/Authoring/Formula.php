<?php

namespace App\Quizzes\Authoring;

use InvalidArgumentException;

/**
 * Works out formulas such as "{a} * sqrt({b}) + 2" for calculated questions, without ever running them as code.
 *
 * The key of a calculated question holds wildcards [['name', 'min', 'max', 'decimals']] and answers whose 'value' is a formula.
 */
class Formula
{
    private const FUNCTIONS = [
        'abs' => 1, 'ceil' => 1, 'floor' => 1, 'sqrt' => 1, 'exp' => 1, 'log' => 1, 'log10' => 1,
        'sin' => 1, 'cos' => 1, 'tan' => 1, 'asin' => 1, 'acos' => 1, 'atan' => 1, 'deg2rad' => 1, 'rad2deg' => 1,
        'pow' => 2, 'min' => 2, 'max' => 2, 'round' => 2, 'pi' => 0,
    ];

    /** @var list<string> */
    private array $tokens;

    private int $at = 0;

    /** @param  array<string, float|int|string>  $values  by wildcard name */
    private function __construct(string $formula, private readonly array $values)
    {
        preg_match_all('/\s*(\{[a-z][a-z0-9_]*\}|\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|\*\*|[a-z][a-z0-9]*|[-+*\/%^(),]|\S)/i', $formula, $found);

        $this->tokens = $found[1];
    }

    /**
     * @param  array<string, float|int|string>  $values
     *
     * @throws InvalidArgumentException when the formula cannot be read or has no finite result
     */
    public static function evaluate(string $formula, array $values = []): float
    {
        $reader = new self($formula, $values);
        $result = $reader->sum();

        if ($reader->peek() !== null || ! is_finite($result)) {
            throw new InvalidArgumentException(__('This formula cannot be worked out.'));
        }

        return $result;
    }

    /** @return list<string> the names used as {name} in these texts */
    public static function wildcards(string ...$texts): array
    {
        preg_match_all('/\{([a-z][a-z0-9_]*)\}/i', implode(' ', $texts), $found);

        return array_values(array_unique($found[1]));
    }

    /**
     * Picks numbers and turns the question into a numerical one.
     *
     * @param  array<string, mixed>  $content
     * @param  array<string, mixed>  $key
     * @return array{0: string, 1: array<string, mixed>, 2: array<string, mixed>}
     */
    public static function draw(string $prompt, array $content, array $key): array
    {
        for ($try = 1; ; $try++) {
            $values = [];

            foreach ($key['wildcards'] as $wildcard) {
                $values[$wildcard['name']] = random_int(...self::steps($wildcard)) / 10 ** $wildcard['decimals'];
            }

            try {
                $key = self::key($key, $values);
                break;
            } catch (InvalidArgumentException $e) {
                // Some numbers may divide by zero, so try others.
                throw_if($try === 50, $e);
            }
        }

        return [self::fill($prompt, $values), $content, $key];
    }

    /**
     * The lowest and highest whole number of steps between the limits. Lowest above highest = nothing can be drawn.
     *
     * @param  array{min: float, max: float, decimals: int}  $wildcard
     * @return array{0: int, 1: int}
     */
    public static function steps(array $wildcard): array
    {
        $scale = 10 ** $wildcard['decimals'];

        // Rounded first, because 1.1 * 100 is slightly more than 110 in floats.
        return [(int) ceil(round($wildcard['min'] * $scale, 4)), (int) floor(round($wildcard['max'] * $scale, 4))];
    }

    /**
     * The numerical key for these numbers. The numbers stay in it, so a corrected formula can be applied later.
     *
     * @param  array<string, mixed>  $key
     * @param  array<string, float|int>  $values
     * @return array<string, mixed>
     */
    public static function key(array $key, array $values): array
    {
        $key['values'] = $values;
        $key['answers'] = array_map(
            fn (array $answer) => [...$answer, 'value' => round(self::evaluate($answer['value'], $values), $key['decimals'] ?? 2)],
            $key['answers'],
        );
        unset($key['wildcards']);

        return $key;
    }

    /** @param  array<string, float|int>  $values */
    private static function fill(string $text, array $values): string
    {
        return strtr($text, array_combine(array_map(fn (string $name) => "{{$name}}", array_keys($values)), array_map(strval(...), $values)));
    }

    private function sum(): float
    {
        $left = $this->product();

        while (in_array($this->peek(), ['+', '-'], true)) {
            $left = $this->next() === '+' ? $left + $this->product() : $left - $this->product();
        }

        return $left;
    }

    private function product(): float
    {
        $left = $this->signed();

        while (in_array($this->peek(), ['*', '/', '%'], true)) {
            $sign = $this->next();
            $right = $this->signed();

            if ($right == 0 && $sign !== '*') {
                throw new InvalidArgumentException(__('This formula divides by zero.'));
            }

            $left = match ($sign) {
                '*' => $left * $right,
                '/' => $left / $right,
                '%' => fmod($left, $right),
            };
        }

        return $left;
    }

    private function signed(): float
    {
        return match ($this->peek()) {
            '-' => [$this->next(), -$this->signed()][1],
            '+' => [$this->next(), $this->signed()][1],
            default => $this->power(),
        };
    }

    private function power(): float
    {
        $base = $this->value();

        if (in_array($this->peek(), ['**', '^'], true)) {
            $this->next();

            return $base ** $this->signed();
        }

        return $base;
    }

    private function value(): float
    {
        $token = $this->next();

        if ($token === '(') {
            $value = $this->sum();
            $this->expect(')');

            return $value;
        }

        if ($token !== null && is_numeric($token)) {
            return (float) $token;
        }

        if ($token !== null && $token[0] === '{' && isset($this->values[trim($token, '{}')])) {
            return (float) $this->values[trim($token, '{}')];
        }

        return $this->call(strtolower((string) $token));
    }

    private function call(string $name): float
    {
        if (! isset(self::FUNCTIONS[$name])) {
            throw new InvalidArgumentException($name === ''
                ? __('This formula is not finished.')
                : __('This formula contains something unknown: :part', ['part' => $name]));
        }

        $this->expect('(');
        $given = [];

        for ($i = 0; $i < self::FUNCTIONS[$name]; $i++) {
            if ($i > 0) {
                $this->expect(',');
            }

            $given[] = $this->sum();
        }

        $this->expect(')');

        return (float) ($name === 'round' ? round($given[0], (int) $given[1]) : $name(...$given));
    }

    private function peek(): ?string
    {
        return $this->tokens[$this->at] ?? null;
    }

    private function next(): ?string
    {
        return $this->tokens[$this->at++] ?? null;
    }

    private function expect(string $token): void
    {
        if ($this->next() !== $token) {
            throw new InvalidArgumentException(__('This formula is missing “:part”.', ['part' => $token]));
        }
    }
}
