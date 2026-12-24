<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Wordgames\Crossword;
use Addons\Wordgames\Kind;
use Addons\Wordgames\Livewire\CopyWords;
use Addons\Wordgames\Livewire\Play as PlayPage;
use Addons\Wordgames\Livewire\Scores;
use Addons\Wordgames\Models\Game;
use Addons\Wordgames\Models\Play;
use Addons\Wordgames\Models\Word;
use Addons\Wordgames\Plays;
use Addons\Wordgames\Round;
use Addons\Wordgames\WordgamesType;
use Addons\Wordgames\Words;
use App\Accounts\ExportPersonalData;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Content\Outline;
use App\Courses\ResetCourse;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\EnrolmentMethod;
use App\Models\Glossary;
use App\Models\GlossaryEntry;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\Group;
use App\Models\Section;
use App\Models\User;
use App\People\Accounts;
use App\Settings\Settings;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Random\Engine\Mt19937;
use Random\Randomizer;
use Tests\AddonTestCase;

class WordgamesTest extends AddonTestCase
{
    private const string LIST = "whale = The largest animal\nshark = A fish with many rows of teeth\nseal = It claps on the beach\ncoral = It builds a reef";

    protected string $addon = 'wordgames';

    private Course $course;

    private Section $section;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->section = Section::factory()->for($this->course)->create();
    }

    private function person(string $role = 'student'): User
    {
        return match ($role) {
            'admin' => User::factory()->admin()->create(),
            'stranger' => User::factory()->enrolledIn(Course::factory()->create())->create(),
            default => User::factory()->enrolledIn($this->course, CourseRole::from($role))->create(),
        };
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $fields
     */
    private function game(string $game = 'guess', array $settings = [], array $fields = []): Activity
    {
        $activity = Activity::factory()->for($this->section)->create(['type' => 'wordgames', 'title' => 'Sea words', 'completion_rule' => 'submitted', ...$fields]);
        $type = app(WordgamesType::class);
        $type->save($activity, ['game' => $game, 'words' => self::LIST, 'words_per_round' => 4, ...$settings] + $type->defaults());

        return $activity->fresh();
    }

    private function open(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as->fresh())->test(PlayPage::class, ['activity' => $activity->fresh()]);
    }

    /** Plays a round that is on to its end, with this many words right. */
    private function finish(Testable $page, Activity $activity, User $student, int $right): Testable
    {
        $round = Plays::current($activity, $student)->state;
        $count = count($round['words']);

        // The wrong tries come first, because the last pair that is left is always found.
        for ($i = 0; $round['game'] === 'pairs' && $i < $count - $right; $i++) {
            $page->call('pair', $i, array_search(($i + 1) % $count, $round['clues'], true));
        }

        foreach ($round['words'] as $i => $word) {
            if ($round['game'] === 'guess') {
                $letters = Words::letters($word['word']);

                foreach ($i < $right ? array_unique($letters) : array_slice(array_diff($round['letters'], $letters), 0, Round::LIGHTS) as $letter) {
                    $page->call('letter', $i, $letter);
                }

                $page->call('next', $i);
            } elseif ($round['game'] === 'pairs') {
                $page->call('pair', $i, array_search($i, $round['clues'], true));
            }
        }

        if ($round['game'] === 'crossword') {
            $typed = array_map(fn (array $word, int $i) => $i < $right ? mb_strtoupper($word['word']) : 'x', $round['words'], array_keys($round['words']));

            for ($checks = 0; $checks < ($right === $count ? 1 : Round::CHECKS); $checks++) {
                $page->call('check', $checks, $typed);
            }
        }

        return $page;
    }

    private function play(Activity $activity, User $student, int $right): Testable
    {
        return $this->finish($this->open($activity, $student)->call('start')->assertHasNoErrors(), $activity, $student, $right);
    }

    private function points(Activity $activity, User $student): ?float
    {
        $points = Grade::whereRelation('gradeItem', 'activity_id', $activity->id)->where('user_id', $student->id)->value('points');

        return $points === null ? null : (float) $points;
    }

    private function isDone(Activity $activity, User $student): bool
    {
        return ActivityCompletion::where('activity_id', $activity->id)->where('user_id', $student->id)->exists();
    }

    /** @return list<string> */
    private function words(Activity $activity): array
    {
        return Word::where('activity_id', $activity->id)->orderBy('position')->pluck('word')->all();
    }

    public function test_the_tables_come_and_go(): void
    {
        $tables = fn () => array_values(array_filter(Schema::getTableListing(schemaQualified: false), fn (string $table) => str_starts_with($table, 'wordgames')));
        $this->assertEqualsCanonicalizing(['wordgames_games', 'wordgames_words', 'wordgames_plays'], $tables());

        app('migrator')->reset([$this->folder().'/migrations']);
        $this->assertSame([], $tables());
    }

    public function test_who_reaches_which_page(): void
    {
        $activity = $this->game();
        $student = $this->person();
        $show = route('activities.show', $activity);
        $scores = route('wordgames.scores', $activity);
        $this->assertStringEndsWith("/addons/wordgames/activities/{$activity->id}/scores", $scores);

        $this->get($show)->assertRedirect(route('login'));
        $this->get($scores)->assertRedirect(route('login'));

        foreach (['student' => [200, 403], 'stranger' => [404, 404], 'assistant' => [200, 200], 'teacher' => [200, 200], 'admin' => [200, 200]] as $role => [$onShow, $onScores]) {
            $this->actingAs($this->person($role));
            $this->get($show)->assertStatus($onShow);
            $this->get($scores)->assertStatus($onScores);
        }

        $this->get($show)->assertSee($scores)->assertSee('Try the game')->assertSee('Words in the list');
        $this->get($scores)->assertSee($student->name);
        $this->actingAs($student)->get($show)->assertSee('Start the game')->assertDontSee('Words in the list')->assertDontSee($scores);

        $page = Activity::factory()->for($this->section)->page()->create();
        $this->actingAs($this->person('teacher'))->get(route('wordgames.scores', $page))->assertNotFound();
        $activity->update(['is_visible' => false]);
        $this->actingAs($student)->get($show)->assertNotFound();

        // Somebody who is no assistant any more, with the page still open.
        $activity->update(['is_visible' => true]);
        $assistant = $this->person('assistant');
        $open = Livewire::actingAs($assistant)->test(Scores::class, ['activity' => $activity->fresh()]);
        $assistant->enrolments()->update(['role' => 'student']);
        $this->actingAs($assistant->fresh());
        $open->call('download')->assertForbidden();
    }

    public function test_from_the_form_to_a_finished_game(): void
    {
        $teacher = $this->person('teacher');
        Livewire::actingAs($teacher)->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'wordgames'])
            ->assertSee('Words and clues')->assertDontSee('Copy from a glossary')
            ->set('title', 'Sea words')->set('completion_rule', 'passed')
            ->set('settings.words', self::LIST)->set('settings.words_per_round', '4')->set('settings.pass_points', '60')
            ->call('save')->assertHasNoErrors();

        $activity = Activity::sole();
        $this->assertSame(['whale', 'shark', 'seal', 'coral'], $this->words($activity));

        $student = $this->person();
        $page = $this->play($activity, $student, 2)->assertSee('This round is over')->assertSee('50.00%')->assertSee('2 of the 4 words were right.');
        $this->assertSame([50.0, false], [$this->points($activity, $student), $this->isDone($activity, $student)]);
        $this->assertStringContainsString('$parent?.$refresh()', json_encode($page->effects));

        $this->play($activity, $student, 4)->assertSee('Well done, every word is right!')->assertSee('Your best score: 100.00%');
        $this->assertSame([100.0, true], [$this->points($activity, $student), $this->isDone($activity, $student)]);

        // The form brings back what was saved, and saving it again changes nothing.
        $form = Livewire::actingAs($teacher)->test(EditActivity::class, ['activity' => $activity])
            ->assertSet('settings.words', self::LIST)->assertSet('settings.words_per_round', 4)->assertSet('settings.pass_points', '60');
        $form->call('save')->assertHasNoErrors();
        $this->assertSame([4, 1, 2], [Word::count(), Game::count(), Play::count()]);
    }

    public function test_the_form_refuses_what_is_wrong(): void
    {
        $form = Livewire::actingAs($this->person('teacher'))->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'wordgames'])
            ->set('title', 'Sea words')->call('save')->assertHasErrors('settings.words');

        foreach ([
            "whale = Large\nshark" => 'Line 2: write a word, an equals sign and a clue.',
            "whale = Large\n\n = Fast" => 'Line 3: write a word, an equals sign and a clue.',
            'a = The first letter' => 'Line 1: a word needs at least 2 letters.',
            '?! = Signs' => 'Line 1: a word needs at least 2 letters.',
            str_repeat('a', 31).' = Long' => 'Line 1: a word can have 30 letters at most.',
            'whale = '.str_repeat('a', 301) => 'Line 1: a clue can have 300 letters at most.',
            "sea lion = Large\nSea-Lion = Loud" => 'Line 2: this word is on line 1 too.',
            "whale = Large\nshark = large" => 'Line 2: this clue is on line 1 too.',
            implode("\n", array_map(fn (int $n) => "word{$n} = Clue {$n}", range(1, 201))) => 'A list can have 200 words at most.',
            "whale = Large\nshark = Fast" => 'There are 2 words in the list, and a round needs 5.',
        ] as $list => $message) {
            $form->set('settings.words', $list)->call('save')->assertHasErrors('settings.words')->assertSee($message);
        }

        $form->set('settings.words', self::LIST)->set('settings.game', 'chess')->set('settings.words_per_round', '2')->set('settings.max_rounds', '-1')->set('settings.pass_points', '101')
            ->call('save')->assertHasErrors(['settings.game', 'settings.words_per_round', 'settings.max_rounds', 'settings.pass_points']);
        $form->set('settings.game', 'crossword')->set('settings.words_per_round', '3')->set('settings.max_rounds', '0')->set('settings.pass_points', '')
            ->set('settings.words', "aaa = One\nbbb = Two\nccc = Three")->call('save')->assertHasErrors('settings.words')->assertSee('No crossword can be made of these words');
        $this->assertSame([0, 0], [Word::count(), Activity::count()]);
    }

    public function test_letters_are_compared_without_capitals_and_with_accents(): void
    {
        $this->assertSame([['word' => 'Crème brûlée', 'clue' => 'E = mc2, or a dessert']], Words::parse("  Cre\u{300}me   brûlée =  E = mc2, or a  dessert \r\n\r\n"));
        $this->assertSame(['c', 'r', 'è', 'm', 'e', 'b', 'r', 'û', 'l', 'é', 'e'], Words::letters('Crème Brûlée'));
        $this->assertSame(['नि', 'य', 'म'], Words::letters('नियम')); // a letter and its sign are one
        $this->assertNotSame(Words::key('peche'), Words::key('pêche'));

        $round = ['game' => 'guess', 'at' => 0, 'letters' => ['c', 'e', 'é', 'f', 'a'], 'words' => [['word' => 'Café-au', 'clue' => 'Hot', 'tried' => [], 'right' => null]]];
        $this->assertSame([null, null, null, null, '-', null, null], Round::show($round)['signs']);
        $round = Round::letter(Round::letter(Round::letter($round, 0, 'c'), 0, 'e'), 0, 'é');
        $this->assertSame(['C', null, null, 'é', '-', null, null], Round::show($round)['signs']);
        $this->assertSame(7, Round::show($round)['lights']);
    }

    /** @return array<string, array{string}> */
    public static function games(): array
    {
        return ['guess' => ['guess'], 'pairs' => ['pairs'], 'crossword' => ['crossword']];
    }

    #[DataProvider('games')]
    public function test_a_game_is_won_half_won_and_lost(string $game): void
    {
        foreach ([4 => 100.0, 2 => 50.0, 0 => 0.0] as $right => $score) {
            $activity = $this->game($game, $game === 'crossword' ? ['words' => self::LIST."\nstarfish = It has five arms"] : []);
            $student = $this->person();

            // The random crossword of five words can always place four of them.
            $page = $this->play($activity, $student, $right)->assertSee("Score: {$score}.00%")->assertDontSee('Check my words');
            $play = Play::where('user_id', $student->id)->sole();
            $page->assertSee($play->state['words'][0]['word']);
            $this->assertSame([4, $score, true], [count($play->state['words']), (float) $play->score, $play->finished_at !== null]);
            $this->assertSame([$score, true], [$this->points($activity, $student), $this->isDone($activity, $student)]);
        }
    }

    #[DataProvider('games')]
    public function test_the_page_of_a_running_game_does_not_know_the_answers(string $game): void
    {
        $activity = $this->game($game);
        $student = $this->person();
        $page = $this->open($activity, $student)->call('start')->assertHasNoErrors();
        $state = Plays::current($activity, $student)->state;
        $sent = fn () => mb_strtolower($page->html().json_encode($page->snapshot).json_encode($page->effects));

        if ($game === 'pairs') {
            // The words are on the page by nature. Which clue goes with which is not.
            $page->assertSee('whale')->assertSee('It builds a reef');
            $this->assertSame([null, null, null, null], array_column(Round::show($state)['clues'], 'word'));
            $this->assertStringNotContainsString('the largest animal', json_encode($page->snapshot));

            return;
        }

        foreach ($state['words'] as $word) {
            $this->assertStringNotContainsString($word['word'], $sent());
        }

        // Nor after a wrong move, or on the page as a whole.
        $game === 'guess' ? $page->call('letter', 0, 'z')->call('next', 0) : $page->call('check', 0, ['x', 'y', 'z']);
        $whole = mb_strtolower($this->actingAs($student)->get(route('activities.show', $activity))->assertOk()->getContent());

        foreach ($state['words'] as $word) {
            $this->assertStringNotContainsString($word['word'], $sent());
            $this->assertStringNotContainsString($word['word'], $whole);
        }
    }

    public function test_a_round_goes_on_later_and_belongs_to_one_student(): void
    {
        $activity = $this->game();
        [$student, $other] = [$this->person(), $this->person()];
        $page = $this->open($activity, $student)->call('start');
        $play = Play::sole();
        $first = Words::letters($play->state['words'][0]['word'])[0];
        $page->call('letter', 0, $first)->assertSee("\"{$first}\" is in the word.");
        $page->call('letter', 0, $first); // twice is once
        $page->call('letter', 0, 'z')->assertSee('7 lights left');

        // On another device.
        $this->open($activity, $student)->assertSet('playId', $play->id)->assertSee('Word 1 of 4')->assertSee('7 lights left')->assertDontSee('Start the game');
        $this->assertSame([$first, 'z'], $play->fresh()->state['words'][0]['tried']);

        $this->open($activity, $other)->assertSet('playId', null)->assertSee('Start the game')->call('letter', 0, 'z');
        $this->assertThrows(fn () => Plays::move($activity, $other, $play->id, fn (array $round) => $round), ModelNotFoundException::class);
        $this->assertThrows(fn () => Plays::find($this->game(), $student, $play->id), ModelNotFoundException::class);
        $this->assertSame([$first, 'z'], $play->fresh()->state['words'][0]['tried']);

        $this->expectExceptionMessage('Cannot update locked property');
        $this->open($activity, $other)->set('playId', $play->id);
    }

    public function test_moves_that_make_no_sense_change_nothing(): void
    {
        $student = $this->person();

        $guess = $this->game();
        $page = $this->open($guess, $student)->call('start');
        $before = Plays::current($guess, $student)->state;
        $page->call('letter', 3, 'a')->call('letter', 0, 'é')->call('letter', 0, 'ab')->call('next', 0)->call('pair', 0, 0)->call('check', 0, ['whale'])->call('type', 0, 'whale')->assertOk();
        $this->assertSame($before, Plays::current($guess, $student)->state);

        $pairs = $this->game('pairs');
        $page = $this->open($pairs, $student)->call('start');
        $before = Plays::current($pairs, $student)->state;
        $page->call('pair', 9, 0)->call('pair', 0, 9)->call('pair', -1, -1)->call('letter', 0, 'a')->assertOk();
        $this->assertSame($before, Plays::current($pairs, $student)->state);
        // A pair that was found is not wrong afterwards.
        $page->call('pair', 0, $at = array_search(0, $before['clues'], true))->assertSee('1 of 4 pairs found')->call('pair', 0, ($at + 1) % 4)->call('pair', 1, $at);
        $this->assertSame([true, null, null, null], array_column(Plays::current($pairs, $student)->state['words'], 'right'));

        $crossword = $this->game('crossword', ['words_per_round' => 3]);
        $page = $this->open($crossword, $student)->call('start');
        $page->call('type', 7, 'x')->call('type', 0, str_repeat('x', 99))->call('check', 2, [])->call('check', 0, [1 => 'x', 2 => ['y'], 'z' => 'z'])->call('check', 0, []);
        $state = Plays::current($crossword, $student)->state;
        $this->assertSame([1, str_repeat('x', 60), 'x', ''], [$state['checks'], ...array_column($state['words'], 'typed')]);
    }

    public function test_a_crossword_can_be_checked_three_times(): void
    {
        $activity = $this->game('crossword', ['words_per_round' => 3]);
        $student = $this->person();
        $page = $this->open($activity, $student)->call('start')->assertSee('Fill in the 3 words')->assertSee('You can check 3 times.')->assertSee('Across')->assertSee('Down');
        $words = array_column(Plays::current($activity, $student)->state['words'], 'word');

        // What was typed is there again on another device.
        $page->call('type', 0, $words[0]);
        $this->open($activity, $student)->assertSeeHtml($words[0]);

        $page->call('check', 0, [strtoupper($words[0]), 'wrong', ''])->assertSee('One of the 3 words is right')->assertSee('You can check 2 times.');
        // A word that is right stays, also when an old tab sends something else for it.
        $page->call('check', 1, ['spoiled', $words[1], ''])->assertSee('2 of the 3 words are right')->assertSee('This is your last check.');
        $page->call('check', 2, ['', '', 'wrong'])->assertSee('Score: 66.67%');
        $this->assertSame(66.67, $this->points($activity, $student));

        // It is closed now.
        $page->call('check', 3, ['', '', $words[2]])->call('type', 2, $words[2]);
        $this->assertSame([3, 66.67], [Play::sole()->state['checks'], (float) Play::sole()->score]);
    }

    public function test_words_of_a_crossword_cross_on_equal_letters_and_touch_nowhere_else(): void
    {
        $words = array_map(fn (string $word) => ['word' => $word, 'clue' => "About {$word}"], [
            'whale', 'shark', 'seal', 'coral', 'starfish', 'octopus', 'sea lion', 'squid', 'crab', 'lobster', 'Anemone', 'plankton', 'tide', 'reef', 'méduse', 'eel', 'pearl', 'dolphin', 'sea-horse', 'urchin', 'krill', 'orca',
        ]);

        for ($seed = 1; $seed <= 15; $seed++) {
            $max = 3 + $seed;
            $placed = Crossword::make($words, $max, new Randomizer(new Mt19937($seed)));
            $this->assertEquals($placed, Crossword::make($words, $max, new Randomizer(new Mt19937($seed))), 'the same seed gives the same crossword');
            $this->assertCount($max, $placed);
            $this->assertCount($max, array_unique(array_column($placed, 'word')));

            $cells = $meant = [];
            foreach ($placed as ['word' => $word, 'x' => $x, 'y' => $y, 'across' => $across]) {
                foreach (Words::letters($word) as $i => $letter) {
                    [$cx, $cy] = $across ? [$x + $i, $y] : [$x, $y + $i];
                    $this->assertSame($letter, $cells[$cy][$cx] ??= $letter);
                }
                $meant[] = Words::key($word).($across ? '>' : 'v');
            }

            // Whatever can be read in the grid is a word that was put there, and nothing else.
            $columns = max(array_map(fn (array $row) => max(array_keys($row)), $cells));
            $rows = max(array_keys($cells));
            $line = fn (callable $at, int $length) => array_filter(explode(' ', implode('', array_map(fn (int $n) => $at($n) ?? ' ', range(0, $length)))), fn (string $read) => count(Words::letters($read)) > 1);
            $read = [];
            foreach (range(0, $rows) as $y) {
                array_push($read, ...array_map(fn (string $word) => "{$word}>", $line(fn (int $x) => $cells[$y][$x] ?? null, $columns)));
            }
            foreach (range(0, $columns) as $x) {
                array_push($read, ...array_map(fn (string $word) => "{$word}v", $line(fn (int $y) => $cells[$y][$x] ?? null, $rows)));
            }
            $this->assertEqualsCanonicalizing($meant, $read);

            // One piece: every word crosses another. From the corner on, not wider than high, and numbered in reading order.
            $letters = array_sum(array_map(fn (array $word) => count(Words::letters($word['word'])), $placed));
            $this->assertGreaterThanOrEqual($max - 1, $letters - array_sum(array_map(count(...), $cells)));
            $this->assertSame([0, 0], [min(array_column($placed, 'x')), min(array_column($placed, 'y'))]);
            $this->assertLessThanOrEqual($rows, $columns);
            $order = array_map(fn (array $word) => $word['y'] * 100 + $word['x'], $placed);
            $sorted = $order;
            sort($sorted);
            $this->assertSame([$sorted, range(1, count(array_unique($order)))], [$order, array_values(array_unique(array_column($placed, 'number')))]);
        }
    }

    public function test_words_that_do_not_fit_stay_out_of_a_crossword(): void
    {
        $words = fn (string ...$words) => array_map(fn (string $word) => ['word' => $word, 'clue' => "About {$word}"], $words);

        $this->assertNull(Crossword::make($words('aaa', 'bbb', 'ccc', 'ddd'), 4));
        $this->assertNull(Crossword::make($words('ab', 'bc', 'xyz'), 3)); // two cross, and that is too few
        $placed = Crossword::make($words('zzzzzzzz', 'whale', 'shark', 'seal', 'coral'), 5, new Randomizer(new Mt19937(1)));
        $this->assertEqualsCanonicalizing(['whale', 'shark', 'seal', 'coral'], array_column($placed, 'word'));
    }

    public function test_the_number_of_rounds_has_a_limit(): void
    {
        $activity = $this->game(settings: ['max_rounds' => 2]);
        $student = $this->person();
        [$phone, $laptop] = [$this->open($activity, $student)->assertSee('You can play 2 more rounds.'), $this->open($activity, $student)];

        // Started twice at the same moment is one round.
        $phone->call('start');
        $laptop->call('start')->assertHasNoErrors();
        $this->assertSame(1, Play::count());
        $this->assertSame($phone->get('playId'), $laptop->get('playId'));

        $this->finish($phone, $activity, $student, 1)->assertSee('You can play 1 more round.');
        $this->play($activity, $student, 0)->assertSee('You have played all your rounds.')->assertDontSee('Play again')
            ->call('start')->assertHasErrors('start');
        $this->assertSame(2, Play::count());
        $this->open($activity, $student)->assertSee('You have played all your rounds.')->assertSee('Your best score: 25.00%');
        $this->open($activity, $this->person())->assertSee('You can play 2 more rounds.');
    }

    public function test_no_round_is_made_for_somebody_who_gets_none(): void
    {
        $activity = $this->game('crossword', ['words_per_round' => 3, 'max_rounds' => 1]);
        $student = $this->person();
        $play = Plays::start($activity, $student);

        $lists = 0;
        DB::listen(function (QueryExecuted $query) use (&$lists): void {
            $lists += str_contains($query->sql, 'wordgames_words') ? 1 : 0;
        });

        $this->assertTrue(Plays::start($activity, $student)->is($play)); // the open one
        $play->update(['finished_at' => now(), 'score' => 0]);
        $this->assertNull(Plays::start($activity, $student)); // all played
        $this->assertSame(0, $lists, 'the list is only read to make a round of it');
    }

    public function test_nobody_can_start_rounds_all_the_time(): void
    {
        $activity = $this->game('crossword', ['words_per_round' => 3]);
        $teacher = $this->person('teacher');
        $page = $this->open($activity, $teacher);

        for ($i = 0; $i < 10; $i++) {
            $page->call('start')->assertHasNoErrors();
        }

        $round = session("wordgames.{$activity->id}");
        $page->call('start')->assertHasErrors('start')->assertSee('Start over with other words')->assertSee('You are starting rounds very quickly.');
        $this->assertSame($round, session("wordgames.{$activity->id}"));

        // Somebody else can, and after a minute so can this one.
        $this->open($activity, $this->person())->call('start')->assertHasNoErrors();
        $this->travel(61)->seconds();
        Livewire::actingAs($teacher);
        $page->call('start')->assertHasNoErrors();
    }

    public function test_the_best_round_counts_and_not_the_last(): void
    {
        $activity = $this->game('pairs');
        $student = $this->person();

        $this->play($activity, $student, 1);
        $this->assertSame(25.0, $this->points($activity, $student));
        $this->play($activity, $student, 3);
        $this->play($activity, $student, 0);
        $this->assertSame(75.0, $this->points($activity, $student));
        $this->assertSame([75.0, 0.0], [(float) Play::max('score'), (float) Play::latest('id')->first()->score]);

        // The gradebook may count this activity with another number of points.
        GradeItem::where('activity_id', $activity->id)->update(['max_points' => 20]);
        $this->play($activity->fresh(), $student, 4);
        $this->assertSame(20.0, $this->points($activity, $student));
    }

    public function test_practice_has_no_grade(): void
    {
        $activity = $this->game(settings: ['is_practice' => true]);
        $student = $this->person();
        $this->play($activity, $student, 2)->assertSee('50.00%');
        $this->assertSame([0, true], [GradeItem::count(), $this->isDone($activity, $student)]);

        $form = fn () => Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity->fresh()]);
        $form()->set('completion_rule', 'passed')->call('save')->assertHasErrors('completion_rule');

        // When it counts from now on, so does what was played.
        $form()->set('settings.is_practice', false)->call('save')->assertHasNoErrors();
        $this->assertSame(50.0, $this->points($activity, $student));

        $form()->set('settings.is_practice', true)->call('save')->assertHasNoErrors();
        $this->play($activity->fresh(), $student, 4);
        $this->assertNull(Grade::where('points', 100)->first());
    }

    public function test_staff_try_the_game_and_leave_nothing_behind(): void
    {
        $activity = $this->game('crossword', ['words_per_round' => 3]);

        foreach (['assistant', 'teacher', 'admin'] as $role) {
            $person = $this->person($role);
            $page = $this->open($activity, $person)->assertSee('Try the game')->call('start')->assertHasNoErrors()->assertSee('Fill in the 3 words')->assertSee('Start over with other words');
            $round = session("wordgames.{$activity->id}");
            $this->open($activity, $person)->assertSee('Fill in the 3 words');
            $page->call('check', 0, array_column($round['words'], 'word'))->assertSee('Score: 100.00%');
            $this->open($activity, $person)->assertDontSee('Score: 100.00%')->assertSee('Try the game');
        }

        // A teacher who looks at the course as a student does.
        $teacher = $this->person('teacher');
        session(["role_switch.{$this->course->id}" => 'student']);
        $this->open($activity, $teacher)->assertSee('Try the game')->assertDontSee('Words in the list')->call('start')->assertHasNoErrors()->assertSee('Fill in the 3 words');
        $this->assertSame([0, 0, 0], [Play::count(), Grade::count(), ActivityCompletion::count()]);
    }

    public function test_nobody_plays_who_may_only_read(): void
    {
        $activity = $this->game();
        $student = $this->person();
        $page = $this->open($activity, $student)->call('start');
        $play = Play::sole();

        $activity->update(['closes_at' => now()->subMinute()]);
        $page->call('letter', 0, 'z')->assertOk()->assertSee('You cannot play here now.');
        $this->assertSame([], $play->fresh()->state['words'][0]['tried']);
        $this->open($activity, $student)->assertSee('You cannot play here now.')->assertDontSee('Word 1 of 4');
        $this->open($activity, $this->person())->assertDontSee('Start the game')->call('start')->assertForbidden();
        $this->open($activity, $this->person('stranger'))->assertNotFound();

        $activity->update(['closes_at' => null]);
        Settings::set('allow_guest_access', true);
        EnrolmentMethod::create(['course_id' => $this->course->id, 'type' => 'guest', 'enabled' => true, 'position' => 9]);
        $this->open($activity, User::factory()->create())->assertOk()->assertSee('Guess the word')->assertDontSee('Start the game')->call('start')->assertForbidden();
        $this->assertSame(1, Play::count());
    }

    public function test_a_change_of_the_list_leaves_a_running_round_alone(): void
    {
        $activity = $this->game(settings: ['words_per_round' => 3]);
        $student = $this->person();
        $page = $this->open($activity, $student)->call('start');

        app(WordgamesType::class)->save($activity, ['game' => 'pairs', 'words' => "ship = Sails\nboat = Rows\nraft = Drifts", 'words_per_round' => 3, 'max_rounds' => 0]);
        $this->finish($page, $activity, $student, 3)->assertSee('Score: 100.00%');
        $this->open($activity, $student)->call('start')->assertSee('Choose a word, then its clue')->assertSee('raft')->assertDontSee('whale');
    }

    public function test_words_come_from_a_glossary(): void
    {
        $glossary = Activity::factory()->for($this->section)->create(['type' => 'glossary', 'title' => 'Sea glossary']);
        Glossary::create(['activity_id' => $glossary->id]);
        $entry = fn (string $concept, string $definition, bool $approved = true) => GlossaryEntry::create([
            'activity_id' => $glossary->id, 'user_id' => $this->person('teacher')->id, 'concept' => $concept, 'sort_key' => mb_strtolower($concept), 'definition' => $definition, 'is_approved' => $approved,
        ]);
        $entry('Whale', 'Known already');
        $entry('Squid', "It has **ten** arms\n\nand eats & drinks.");
        $entry('Sea lion', 'Two words');
        $entry('Krill', 'Not approved', false);
        $entry('a=b', 'A sum');
        $entry(str_repeat('x', 31), 'Too long');
        $entry('Ray', str_repeat('flat ', 100));

        $form = Livewire::actingAs($this->person('teacher'))->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'wordgames'])->assertSee('Copy from a glossary')->assertSee('Sea glossary');
        $copy = Livewire::actingAs($this->person('teacher'))->test(CopyWords::class, ['course' => $this->course]);
        $copy->call('copy', '')->assertHasErrors('glossary');

        $list = $copy->set('glossary', (string) $glossary->id)->call('copy', "whale = The largest animal\n")->assertHasNoErrors()->effects['returns'][0];
        $this->assertSame(['whale = The largest animal', 'Ray = '.trim(str_repeat('flat ', 60)), 'Squid = It has ten arms and eats & drinks.'], explode("\n", $list));
        $form->set('title', 'Sea')->set('settings.words', $list)->set('settings.words_per_round', '3')->call('save')->assertHasNoErrors();

        // Only a glossary of this course, and only for somebody who may change the course.
        $elsewhere = Activity::factory()->create(['type' => 'glossary']);
        $copy->set('glossary', (string) $elsewhere->id)->call('copy', '')->assertHasErrors('glossary');
        Livewire::actingAs($this->person())->test(CopyWords::class, ['course' => $this->course])->assertForbidden();
        Livewire::actingAs($this->person('assistant'))->test(CopyWords::class, ['course' => $this->course])->assertForbidden();
    }

    public function test_the_scores_follow_the_groups(): void
    {
        $activity = $this->game(fields: ['group_mode' => 'separate']);
        [$red, $blue] = Group::factory()->count(2)->create(['course_id' => $this->course->id]);
        [$mine, $theirs, $assistant] = [$this->person(), $this->person(), $this->person('assistant')];
        Groups::add($red, [$mine->id, $assistant->id]);
        Groups::add($blue, [$theirs->id]);
        $this->play($activity, $theirs, 1);
        $this->play($activity, $theirs, 3);
        $file = fn (Testable $page) => base64_decode($page->effects['download']['content']);

        $page = Livewire::actingAs($assistant)->test(Scores::class, ['activity' => $activity])->assertSee($mine->name)->assertDontSee($theirs->name);
        $this->assertStringNotContainsString($theirs->email, $file($page->call('download')));
        $page->set('group', (string) $blue->id)->assertDontSee($theirs->name);
        $this->open($activity, $assistant)->assertSeeInOrder(['Students who finished a game', '0']);

        $teacher = $this->person('teacher');
        $page = Livewire::actingAs($teacher)->test(Scores::class, ['activity' => $activity])->assertSee($mine->name)->assertSee($theirs->name)->assertSee('75.00%')
            ->set('group', (string) $blue->id)->assertDontSee($mine->name);
        $csv = $file($page->call('download'));
        $this->assertStringContainsString('Name,Email,"Finished games","Best score %","Last game"', $csv);
        $this->assertStringContainsString("{$theirs->email},2,75,", $csv);
        $this->assertSame(2, AuditEvent::where('name', 'wordgames.scores.downloaded')->count());
        $this->open($activity, $teacher)->assertSeeInOrder(['Students who finished a game', '1'])->assertViewHas('players', 1);

        // Whoever left the course is in the list no more, and so not in the number either.
        $theirs->enrolments()->update(['ended_at' => now()]);
        $this->open($activity, $teacher)->assertViewHas('players', 0);
        Livewire::actingAs($teacher)->test(Scores::class, ['activity' => $activity])->set('group', '')->assertDontSee($theirs->name);
    }

    public function test_a_big_course_needs_no_query_for_each_person(): void
    {
        $activity = $this->game();
        $teacher = $this->person('teacher');
        $count = function () use ($activity, $teacher): array {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::actingAs($teacher->fresh())->test(Scores::class, ['activity' => $activity->fresh()])->assertOk();
            $scores = count(DB::getQueryLog());
            $this->open($activity, $teacher)->assertOk();

            return [$scores, count(DB::getQueryLog())];
        };
        $played = fn () => Play::create(['activity_id' => $activity->id, 'user_id' => $this->person()->id, 'state' => [], 'score' => 50, 'started_at' => now(), 'finished_at' => now()]);
        $played();
        $count(); // the site settings are read once
        $few = $count();

        for ($i = 0; $i < 20; $i++) {
            $played();
        }

        $this->assertSame($few, $count());
        $this->assertCount(21, app(WordgamesType::class)->submitters($activity));
    }

    public function test_the_copy_of_own_data_and_erasing(): void
    {
        $activity = $this->game();
        [$student, $other] = [$this->person(), $this->person()];
        $this->play($activity, $student, 3);
        $this->play($activity, $other, 1);

        $data = ExportPersonalData::data($student)['wordgames'];
        $this->assertSame([['Sea words', 75.0]], array_map(fn (array $row) => [$row['game'], (float) $row['percent']], $data));
        $this->assertNotNull($data[0]['finished_at']);
        $this->assertSame([], ExportPersonalData::data($this->person('teacher'))['wordgames']);

        Accounts::erase($student);
        $this->assertSame([$other->id], Play::pluck('user_id')->all());
    }

    public function test_a_backup_brings_the_game_back(): void
    {
        Storage::fake('local');
        $activity = $this->game('crossword', ['words_per_round' => 3, 'max_rounds' => 5, 'pass_points' => '40']);
        $student = $this->person();
        $this->play($activity, $student, 3);
        $this->open($activity, $student)->call('start');
        $this->actingAs($admin = $this->person('admin'));

        foreach ([false, true] as $people) {
            $path = tempnam(sys_get_temp_dir(), 'wordgames');

            try {
                Writer::write($this->course, $path, $people, files: true);
                $archive = Archive::open($path);
                [$course, $notes] = Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => 'COPY'.(int) $people, 'category_id' => Category::factory()->create()->id], $people);
                $archive->close();
            } finally {
                unlink($path);
            }

            $copy = Activity::where('course_id', $course->id)->sole();
            $this->assertSame([], $notes['check']);
            $this->assertSame(app(WordgamesType::class)->load($activity), app(WordgamesType::class)->load($copy));
            $plays = Play::where('activity_id', $copy->id)->orderBy('id')->get();
            $this->assertSame($people ? [[$student->id, 100.0], [$student->id, 0.0]] : [], $plays->map(fn (Play $play) => [$play->user_id, (float) $play->score])->all());
            $this->assertSame($people ? 100.0 : null, $this->points($copy, $student));

            // The round that was on goes on.
            if ($people) {
                $course->update(['is_published' => true]);
                $this->assertEquals(Play::where('activity_id', $activity->id)->whereNull('finished_at')->sole()->state, $plays[1]->state);
                $this->finish($this->open($copy, $student), $copy, $student, 0)->assertSee('This round is over');
            }
        }
    }

    public function test_copies(): void
    {
        $activity = $this->game('pairs', ['max_rounds' => 3, 'pass_points' => '55.5']);
        $this->play($activity, $this->person(), 2);
        $this->actingAs($this->person('admin'));

        foreach ([Outline::duplicate($activity), Outline::duplicate($activity, Section::factory()->create())] as $copy) {
            $this->assertSame(app(WordgamesType::class)->load($activity), app(WordgamesType::class)->load($copy->fresh()));
            $this->assertSame($copy->course_id, GradeItem::where('activity_id', $copy->id)->sole()->course_id);
            $this->assertSame(0, Play::where('activity_id', $copy->id)->count());
        }

        $this->assertSame(1, Play::count());
    }

    public function test_resetting_the_course_deletes_the_rounds(): void
    {
        $activity = $this->game();
        $student = $this->person();
        $this->play($activity, $student, 2);
        $this->assertArrayHasKey('wordgames', ResetCourse::types($this->course)->all());

        $this->actingAs($this->person('teacher'));
        ResetCourse::run($this->course, ['types' => ['wordgames'], 'completion' => true]);

        $this->assertSame([0, 4], [Play::count(), Word::count()]);
        $this->assertFalse($this->isDone($activity, $student));
    }

    public function test_an_activity_without_words_opens_everywhere(): void
    {
        // As it comes back from "Deleted items" after the plugin was removed with its data.
        $activity = Activity::factory()->for($this->section)->create(['type' => 'wordgames', 'completion_rule' => 'submitted'])->fresh();

        foreach (['student', 'assistant', 'teacher', 'admin'] as $role) {
            $this->actingAs($this->person($role))->get(route('activities.show', $activity))->assertOk()->assertSee('This game has no words yet')->assertDontSee('Start the game')->assertDontSee('Try the game');
            $role === 'student' || $this->get(route('wordgames.scores', $activity))->assertOk();
        }

        $this->open($activity, $this->person())->call('start')->assertHasErrors('start');
        $this->open($activity, $this->person('teacher'))->assertSee('Add words')->call('start')->assertHasErrors('start');
        $this->actingAs($this->person('teacher'))->get(route('activities.edit', $activity))->assertOk();
        $this->assertSame([], app(WordgamesType::class)->submitters($activity));
        $this->assertSame('wordgames', Outline::duplicate($activity)->type);

        // Words, but nobody in the course.
        DB::table('enrolments')->where('role', 'student')->delete();
        $this->get(route('wordgames.scores', $activity))->assertOk()->assertSee('No students here')->assertDontSee('Export to CSV');
    }

    public function test_a_round_that_was_deleted_meanwhile_does_not_break_the_page(): void
    {
        $activity = $this->game();
        $student = $this->person();
        $page = $this->open($activity, $student)->call('start');

        // The course was reset while the page was open.
        Play::query()->delete();
        $page->call('letter', 0, 'a')->assertOk()->assertSee('Start the game');
        $this->open($activity, $student)->assertOk();
    }

    public function test_the_own_data_of_a_deleted_activity_still_has_its_title(): void
    {
        $activity = $this->game();
        $student = $this->person();
        $this->play($activity, $student, 4);
        $activity->delete();

        $this->assertSame(['Sea words'], array_column(ExportPersonalData::data($student)['wordgames'], 'game'));
    }

    public function test_what_people_wrote_is_never_shown_as_html(): void
    {
        $list = "<i>whale</i> = <b>Large</b>\nshark = <u>Fast</u>\nseal = <s>Loud</s>\ncoral = <em>Hard</em>";
        $student = $this->person();

        foreach (['guess', 'pairs', 'crossword'] as $game) {
            $activity = $this->game($game, ['words' => $list, 'words_per_round' => 3]);
            $page = $this->open($activity, $student)->call('start');
            $page->assertDontSeeHtml(['<b>', '<u>', '<s>', '<em>']);
            $this->finish($page, $activity, $student, 3)->assertDontSeeHtml(['<i>whale', '<b>Large', '<u>Fast', '<s>Loud', '<em>Hard']);
        }

        $this->actingAs($this->person('teacher'))->get(route('wordgames.scores', $activity))->assertOk()->assertDontSeeHtml('<i>whale');
    }

    public function test_every_deal_can_be_played(): void
    {
        $words = Words::parse(self::LIST);

        foreach (Kind::cases() as $kind) {
            $round = Round::deal($kind, $words, 3);
            $this->assertCount(3, $round['words']);
            $this->assertSame([false, 0.0], [Round::isOver($round), Round::score($round)]);
        }

        $this->assertThrows(fn () => Words::parse('whale'), ValidationException::class);
    }
}
