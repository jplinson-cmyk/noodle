<?php

namespace Addons\Wordgames;

use Addons\Wordgames\Models\Game;
use Addons\Wordgames\Models\Play;
use Addons\Wordgames\Models\Word;
use App\Activities\ActivityType;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Modules\Activities\GradeColumn;
use Illuminate\Support\Arr;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class WordgamesType extends ActivityType
{
    public function key(): string
    {
        return 'wordgames';
    }

    public function label(): string
    {
        return __('Word game');
    }

    public function description(): string
    {
        return __('A practice game made from your own words and clues: guess the word, pairs or a crossword.');
    }

    public function icon(): string
    {
        return 'light-bulb';
    }

    public function category(): string
    {
        return 'interactive';
    }

    public function graded(): bool
    {
        return true;
    }

    public function defaults(): array
    {
        return ['game' => 'guess', 'words' => '', 'words_per_round' => 5, 'max_rounds' => 0, 'is_practice' => false, 'pass_points' => ''];
    }

    public function rules(): array
    {
        return [
            'game' => ['required', Rule::enum(Kind::class)],
            'words' => ['required', 'string', 'max:70000'], // room for the longest list; parse() counts the words
            'words_per_round' => ['required', 'integer', 'between:3,20'],
            'max_rounds' => ['required', 'integer', 'between:0,1000'],
            'is_practice' => ['required', 'boolean'],
            'pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'between:0,100'],
        ];
    }

    public function settingsView(): string
    {
        return 'wordgames::settings';
    }

    public function load(Activity $a): array
    {
        $game = Game::for($a);
        $pass = GradeColumn::find($a)?->pass_points;

        return [
            'game' => $game->game->value,
            'words' => Word::where('activity_id', $a->id)->orderBy('position')->get()->map(fn (Word $word) => "{$word->word} = {$word->clue}")->implode("\n"),
            ...$game->only('words_per_round', 'max_rounds', 'is_practice'),
            'pass_points' => $pass === null ? '' : (string) (float) $pass,
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $settings += $this->defaults();
        $words = Words::parse((string) $settings['words']);

        if (count($words) < $settings['words_per_round']) {
            throw ValidationException::withMessages(['settings.words' => trans_choice(
                'There is :count word in the list, and a round needs :needed. Add words, or use fewer in a round.|There are :count words in the list, and a round needs :needed. Add words, or use fewer in a round.',
                count($words), ['needed' => $settings['words_per_round']],
            )]);
        }

        if ($settings['game'] === Kind::Crossword->value && Crossword::make($words, (int) $settings['words_per_round']) === null) {
            throw ValidationException::withMessages(['settings.words' => __('No crossword can be made of these words, because too few of them have a letter in common. Add more words.')]);
        }

        // Two teachers who save at the same moment wait for each other here, or the settings and lists of both would mix.
        Game::whereKey($a->id)->lockForUpdate()->first();
        $game = Game::updateOrCreate(['activity_id' => $a->id], Arr::only($settings, ['game', 'words_per_round', 'max_rounds', 'is_practice']));
        Word::where('activity_id', $a->id)->delete();
        Word::insert(array_map(fn (array $word, int $position) => $word + ['activity_id' => $a->id, 'position' => $position], $words, array_keys($words)));

        if ($game->is_practice) {
            GradeColumn::close($a, __('A game that is only practice has no grade. Choose another completion rule.'));

            return;
        }

        try {
            GradeBook::updateItem(GradeColumn::open($a), ['pass_points' => filled($settings['pass_points']) ? $settings['pass_points'] : null]);
        } catch (ValidationException $e) {
            throw ValidationException::withMessages(Arr::prependKeysWith($e->errors(), 'settings.'));
        }

        $a->unsetRelation('gradeItem');
        $game->wasChanged('is_practice') && Plays::recordAll($a);
    }

    public function component(): string
    {
        return 'wordgames::play';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted', 'passed'];
    }

    public function completionLabel(string $rule): string
    {
        return $rule === 'submitted' ? __('Finish a game') : parent::completionLabel($rule);
    }

    public function staffLinks(Activity $a): array
    {
        return [['label' => __('Scores'), 'url' => route('wordgames.scores', $a)]];
    }

    /** Without a settings row there is nothing to copy, and the copy starts with the defaults too. */
    public function duplicate(Activity $from, Activity $to): void
    {
        Game::whereKey($from->id)->exists() && parent::duplicate($from, $to);
    }

    public function reset(Activity $a): void
    {
        Play::where('activity_id', $a->id)->delete();
    }

    public function submitters(Activity $a): array
    {
        return Play::where('activity_id', $a->id)->whereNotNull('finished_at')->distinct()->pluck('user_id')->all();
    }
}
