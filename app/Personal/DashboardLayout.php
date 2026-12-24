<?php

namespace App\Personal;

use App\Models\DashboardBlock;
use App\Models\User;
use App\Support\Modules;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** The blocks on one person's dashboard. The standard set has no rows: they are written on the first change. */
final class DashboardLayout
{
    public const DEFAULT = [
        'main' => ['timeline', 'recent', 'courses'],
        'side' => ['calendar', 'upcoming'],
    ];

    /** @return array<string, string> every block a person can add */
    public static function types(): array
    {
        return [
            'calendar' => __('Calendar'),
            'courses' => __('Course overview'),
            'badges' => __('Latest badges'),
            'files' => __('Private files'),
            'recent' => __('Recently accessed items'),
            'text' => __('Text'),
            'timeline' => __('Timeline'),
            'upcoming' => __('Upcoming events'),
        ] + array_map(fn (array $block): string => __($block['label']), Modules::get('blocks'));
    }

    /** The Livewire component of a block. Those of plugins come from 'blocks' in their register.php. */
    public static function component(string $type): string
    {
        return Modules::get('blocks')[$type]['component'] ?? ($type === 'courses' ? 'home.course-overview' : "home.blocks.{$type}");
    }

    /** @return Collection<int, DashboardBlock> */
    public static function blocks(User $user, string $region): Collection
    {
        return self::all($user)->where('region', $region)->values();
    }

    /** @return list<string> types this person has not placed yet; text can be added any number of times */
    public static function available(User $user): array
    {
        return array_values(array_diff(array_keys(self::types()), self::all($user)->pluck('type')->reject('text')->all()));
    }

    public static function add(User $user, string $type): void
    {
        abort_unless(in_array($type, self::available($user), true), 422);

        self::change($user, fn (Collection $main) => $main->push(new DashboardBlock(['type' => $type])), 'main');
    }

    public static function remove(User $user, string $key): void
    {
        self::change($user);
        self::find($user, $key)->delete();
    }

    /** Position counts from 0 inside the region the block is in. */
    public static function place(User $user, string $key, int $position): void
    {
        self::change($user);
        $block = self::find($user, $key);

        self::change($user, function (Collection $blocks) use ($block, $position) {
            $rest = $blocks->reject(fn (DashboardBlock $other) => $other->is($block))->values();
            $rest->splice(max(0, $position), 0, [$block]);

            return $rest;
        }, $block->region);
    }

    /** One place up (-1) or down (1). */
    public static function step(User $user, string $key, int $step): void
    {
        $region = self::find($user, $key)->region;
        $position = self::blocks($user, $region)->search(fn (DashboardBlock $block) => $block->key() === $key);

        self::place($user, $key, $position + ($step <=> 0));
    }

    /** Moves a block to the end of the other region. */
    public static function switchRegion(User $user, string $key): void
    {
        self::change($user);
        $block = self::find($user, $key);

        self::change($user, fn (Collection $blocks) => $blocks->push($block), $block->region === 'main' ? 'side' : 'main');
    }

    /** @param  array{title: string, body: string}  $config */
    public static function configure(User $user, string $key, array $config): void
    {
        $block = self::find($user, $key);
        abort_unless($block->type === 'text', 422);
        $block->update(['config' => $config]);
    }

    public static function clear(User $user): void
    {
        DashboardBlock::where('user_id', $user->id)->delete();
    }

    public static function find(User $user, string $key): DashboardBlock
    {
        return self::all($user)->first(fn (DashboardBlock $block) => $block->key() === $key) ?? abort(404);
    }

    /** @return Collection<int, DashboardBlock> */
    private static function all(User $user): Collection
    {
        $rows = DashboardBlock::where('user_id', $user->id)->orderBy('position')->orderBy('id')->get()->toBase();

        // An empty dashboard is stored as one placeholder row, or removing the last block would bring the standard set back.
        // The block of a plugin that is turned off keeps its row and is left out, as that placeholder is.
        return $rows->isNotEmpty()
            ? $rows->whereIn('type', array_keys(self::types()))->values()
            : collect(self::DEFAULT)->flatMap(fn (array $types, string $region) => collect($types)
                ->map(fn (string $type, int $index) => new DashboardBlock(['type' => $type, 'region' => $region, 'position' => $index])))->values();
    }

    /**
     * Writes the standard set as rows if needed, then the new order of one region.
     *
     * @param  (callable(Collection<int, DashboardBlock>): Collection<int, DashboardBlock>)|null  $change
     */
    private static function change(User $user, ?callable $change = null, string $region = 'main'): void
    {
        DB::transaction(function () use ($user, $change, $region) {
            if (DashboardBlock::where('user_id', $user->id)->doesntExist()) {
                self::all($user)->each(fn (DashboardBlock $block) => $block->forceFill(['user_id' => $user->id])->save());
                DashboardBlock::create(['user_id' => $user->id, 'type' => 'none', 'region' => 'main', 'position' => 0]);
            }

            if ($change) {
                $change(self::blocks($user, $region))->values()->each(fn (DashboardBlock $block, int $index) => $block
                    ->forceFill(['user_id' => $user->id, 'region' => $region, 'position' => $index])->save());
            }
        });
    }
}
