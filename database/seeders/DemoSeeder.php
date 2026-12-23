<?php

namespace Database\Seeders;

use App\Activities\ActivityTypes;
use App\Assignments\AdvancedGrading;
use App\Content\SubsectionType;
use App\Enums\AttemptStatus;
use App\Enums\CompletionRule;
use App\Enums\SubmissionStatus;
use App\Enums\WorkshopPhase;
use App\Feedback\Questions;
use App\Feedback\Responses;
use App\Files\FileStore;
use App\Forums\ForumType;
use App\Glossary\Entries;
use App\Lesson\Pages;
use App\Messages\Conversations;
use App\Models\Activity;
use App\Models\Badge;
use App\Models\BadgeAward;
use App\Models\Book;
use App\Models\BookChapter;
use App\Models\CalendarEvent;
use App\Models\Category;
use App\Models\Choice;
use App\Models\Cohort;
use App\Models\Course;
use App\Models\CourseUserFlag;
use App\Models\Discussion;
use App\Models\Enrolment;
use App\Models\Folder;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\Outcome;
use App\Models\Post;
use App\Models\ProfileField;
use App\Models\Question;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\RecordSet;
use App\Models\Scale;
use App\Models\Section;
use App\Models\SitePolicy;
use App\Models\Submission;
use App\Models\User;
use App\Models\Wiki;
use App\Models\WikiPage;
use App\Quizzes\AnswerMarker;
use App\Records\Presets;
use App\Records\Records;
use App\Wiki\WikiPages;
use App\Workshop\Allocation;
use App\Workshop\Grading;
use App\Workshop\Phases;
use App\Workshop\Submissions;
use App\Workshop\WorkshopType;
use Illuminate\Database\Seeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Demo people and two courses with work at every stage. Never for a live site.
 *
 * Rows are written directly, not through the action classes, so nobody is notified and past dates can be set.
 */
class DemoSeeder extends Seeder
{
    private const ACCOUNTS = 'app/demo-accounts.txt';

    private User $teacher;

    private User $assistant;

    /** @var Collection<int, User> */
    private Collection $students;

    /** @var list<string> */
    private array $accounts = [];

    public function run(): void
    {
        if (app()->isProduction()) {
            throw new RuntimeException('The demo data must not be loaded on a live site.');
        }

        if (User::where('email', 'admin@noodle.test')->exists()) {
            throw new RuntimeException('The demo data is already here. To start again, run: php artisan migrate:fresh --seed');
        }

        DB::transaction(function () {
            $this->people();
            $this->accountExtras();
            $this->astronomy();
            $this->writing();
            $this->resources();
            $this->courseLayout();
            $this->courseRules();
            $this->teams();
            $this->sightings();
            $this->dictionary();
            $this->peerReview();
            $this->gradebook();
            $this->personalPages();
            $this->quizTaking();
            $this->social();
            $this->teamPoster();
            $this->surveyWordsAndLesson();
            $this->saveAccounts();
        });

        $this->command?->info('Demo accounts are listed in storage/'.self::ACCOUNTS);
    }

    private function people(): void
    {
        $this->person('Ada Lindqvist', 'admin', admin: true);
        $this->teacher = $this->person('Tomas Reyes', 'teacher');
        $this->assistant = $this->person('Priya Nair', 'assistant');
        $this->students = collect(['Amara Osei', 'Ben Carter', 'Chloe Martin', 'Dev Patel', 'Ella Novak'])
            ->map(fn (string $name, int $index) => $this->person($name, 'student'.($index + 1)));
    }

    /** A cohort, an extra profile question and a policy. The policy stays a draft, so nobody is stopped at sign-in. */
    private function accountExtras(): void
    {
        Cohort::factory()->create(['name' => 'Autumn group', 'code' => 'AUT'])->members()->attach($this->students->pluck('id'));
        $tutor = ProfileField::factory()->create(['name' => 'Tutor group', 'shortname' => 'tutor_group', 'type' => 'menu', 'options' => ['North', 'South']]);
        $tutor->values()->create(['user_id' => $this->students[0]->id, 'value' => 'North']);
        SitePolicy::factory()->create(['title' => 'House rules', 'body' => "## House rules\n\n- Be kind.\n- Hand in your own work.", 'status' => 'draft']);
    }

    private function person(string $name, string $account, bool $admin = false): User
    {
        $password = Str::password(16, symbols: false);
        $email = $account.'@noodle.test';
        $this->accounts[] = sprintf('%-15s %-25s %s', $name, $email, $password);

        $person = User::factory()->state(['name' => $name, 'email' => $email, 'password' => $password]);

        return ($admin ? $person->admin() : $person)->create();
    }

    private function saveAccounts(): void
    {
        $text = "Demo accounts for this computer only. Do not use them on a live site.\n\n".implode("\n", $this->accounts)."\n";

        if (File::put(storage_path(self::ACCOUNTS), $text) === false) {
            throw new RuntimeException('Could not save the demo accounts, so no demo data was added.');
        }
    }

    private function astronomy(): void
    {
        $this->course(
            category: 'Science',
            course: ['title' => 'Introduction to Astronomy', 'code' => 'AST-101', 'summary' => 'The night sky, the Solar System and how we know what we know.'],
            page: ['How this course works', "## Welcome\n\nEach week has a short reading, something to practise and a place to talk.\n\n- Plan for **two hours** a week\n- Start with the reading\n- Ask in the forum when you are stuck"],
            link: ['Tonight\'s sky, from NASA', 'https://science.nasa.gov/skywatching/'],
            file: ['Observation sheet', 'observation-sheet.txt', "Date:\nPlace:\nWhat I looked for:\nWhat I saw:\n"],
            essay: ['Moon diary', 'Watch the Moon on **three evenings** and describe what changed. About 300 words.', 'due' => -2],
            marked: 'Clear observations, and you spotted the change in rising time. Next time, note the time of each sighting.',
            questions: [
                ['singleChoice', 2, [], ['selected' => ['a1']], ['selected' => ['a2']]],
                ['multipleChoice', 2, [], ['selected' => ['a1', 'a2']], ['selected' => ['a1', 'a3']]],
                ['shortAnswer', 1, [
                    'text' => 'Which galaxy do we live in?',
                    'answer_key' => ['accepted' => ['Milky Way', 'The Milky Way']],
                    'general_feedback' => 'The Sun is one of its many billions of stars.',
                ], ['text' => 'the milky way'], ['text' => 'Andromeda']],
                ['numeric', 1, [
                    'text' => 'About how many days does the Moon take to orbit the Earth once?',
                    'answer_key' => ['value' => 27.3, 'tolerance' => 0.5],
                    'general_feedback' => 'It takes about 27.3 days, measured against the stars.',
                ], ['text' => '27.3'], ['text' => '27']],
                ['essay', 4, [], ['text' => 'The Earth\'s axis is tilted, so each half leans towards the Sun for part of the year and gets more direct light.'], ['text' => 'The Earth moves closer to the Sun in summer.']],
            ],
            discussion: ['What did you see first?', 'Tell us the first thing you noticed when you looked up this week.', [
                [0, 'The Moon, and one very bright point next to it. I think it was Jupiter.'],
                [1, 'Mostly cloud here. I will try again tomorrow.'],
                [null, 'Jupiter is a good guess, Amara. Check whether it twinkles: planets hardly do.'],
            ]],
        );
    }

    private function writing(): void
    {
        $this->course(
            category: 'Study skills',
            course: ['title' => 'Writing for Study', 'code' => 'WRI-101', 'summary' => 'Plan, draft and improve a short piece of academic writing.'],
            page: ['Plan before you write', "## Three questions\n\n1. What am I being asked?\n2. What do I already know?\n3. What is the one thing I want the reader to remember?"],
            link: ['Find books and articles', 'https://openlibrary.org/'],
            file: ['Planning template', 'planning-template.txt', "Question:\nMain point:\nEvidence 1:\nEvidence 2:\nConclusion:\n"],
            essay: ['One strong paragraph', 'Write one paragraph that makes a point, supports it and explains why it matters.', 'due' => 7],
            marked: 'A clear point with good evidence. The last sentence could say more about why it matters.',
            questions: [
                ['singleChoice', 2, [
                    'text' => 'What should the first sentence of a paragraph usually do?',
                    'content' => ['options' => [['id' => 'a1', 'text' => 'State the main point'], ['id' => 'a2', 'text' => 'List the sources'], ['id' => 'a3', 'text' => 'Repeat the title']], 'shuffle' => true, 'numbering' => 'abc'],
                    'general_feedback' => 'Readers follow you more easily when they know the point first.',
                ], ['selected' => ['a1']], ['selected' => ['a3']]],
                ['multipleChoice', 2, [
                    'text' => 'Which of these need a source?',
                    'content' => ['options' => [['id' => 'a1', 'text' => 'A figure from a report'], ['id' => 'a2', 'text' => 'Another writer\'s idea'], ['id' => 'a3', 'text' => 'Your own conclusion']], 'shuffle' => true, 'numbering' => 'abc'],
                    'general_feedback' => 'Say where facts and ideas came from. Your own thinking needs no source.',
                ], ['selected' => ['a1', 'a2']], ['selected' => ['a1']]],
                ['shortAnswer', 1, [
                    'text' => 'What do we call using someone\'s words without saying so?',
                    'answer_key' => ['accepted' => ['plagiarism', 'plagiarising']],
                    'general_feedback' => 'Plagiarism includes copying ideas, not only words.',
                ], ['text' => 'Plagiarism'], ['text' => 'copying']],
                ['numeric', 1, [
                    'text' => 'You have 600 words and plan three equal parts. How many words is each part?',
                    'answer_key' => ['value' => 200, 'tolerance' => 0],
                    'general_feedback' => '600 divided by 3 is 200.',
                ], ['text' => '200'], ['text' => '200']],
                ['essay', 4, [
                    'text' => 'Explain in your own words why a plan saves time.',
                ], ['text' => 'A plan shows me what is missing before I start, so I rewrite less.'], ['text' => 'Because it is faster.']],
            ],
            discussion: ['How do you plan?', 'Lists, maps, sticky notes? Share what works for you.', [
                [0, 'I write the conclusion first and work backwards.'],
                [1, 'Sticky notes on the wall. I can move them around.'],
                [null, 'Both good. Try each other\'s way once and tell us how it went.'],
            ]],
        );
    }

    /**
     * Amara has finished everything (78% of the marked work). Ben handed in and is waiting for marks.
     * Chloe has started. Dev did the quiz less well and handed in. Ella has done nothing.
     *
     * @param  array<string, string>  $course
     * @param  array{string, string}  $page
     * @param  array{string, string}  $link
     * @param  array{string, string, string}  $file
     * @param  array{0: string, 1: string, due: int}  $essay  title, instructions and days until due
     * @param  list<array{string, int, array<string, mixed>, array<string, mixed>, array<string, mixed>}>  $questions  factory state, points, changes, good response, weak response
     * @param  array{string, string, list<array{int|null, string}>}  $discussion  title, opening post, replies by student index (null = assistant)
     */
    private function course(string $category, array $course, array $page, array $link, array $file, array $essay, string $marked, array $questions, array $discussion): void
    {
        [$amara, $ben, $chloe, $dev] = $this->students;

        $course = Course::factory()->for(Category::factory()->create(['name' => $category]))
            ->create([...$course, 'starts_at' => now()->subWeeks(3)->startOfDay(), 'ends_at' => now()->addMonths(3)->startOfDay()]);

        Enrolment::factory()->for($course)->for($this->teacher)->teacher()->create();
        Enrolment::factory()->for($course)->for($this->assistant)->assistant()->create();
        $this->students->each(fn (User $student) => Enrolment::factory()->for($course)->for($student)->create());

        [$start, $practise, $talk] = collect(['Start here', 'Practise', 'Talk'])
            ->map(fn (string $title) => Section::factory()->for($course)->create(['title' => $title]));

        $reading = Activity::factory()->for($start)->page(['body' => $page[1]])
            ->create(['title' => $page[0], 'completion_rule' => CompletionRule::Viewed]);
        $website = Activity::factory()->for($start)->link(['url' => $link[1]])
            ->create(['title' => $link[0], 'completion_rule' => CompletionRule::Manual]);
        $download = Activity::factory()->for($start)->create(['title' => $file[0], 'completion_rule' => CompletionRule::Viewed]);
        FileStore::store($download, UploadedFile::fake()->createWithContent($file[1], $file[2]), 'content', $this->teacher);

        $assignment = Activity::factory()->for($practise)->assignment()->create([
            'title' => $essay[0], 'intro' => $essay[1], 'completion_rule' => CompletionRule::Submitted,
            'due_at' => now()->addDays($essay['due'])->setTime(17, 0), 'closes_at' => now()->addDays($essay['due'] + 7)->setTime(17, 0),
        ]);
        $quiz = Activity::factory()->for($practise)->quiz(['max_attempts' => 2])->create([
            'title' => 'Check what you know', 'intro' => 'Five short questions. You have two attempts.',
            'due_at' => now()->addDays(5)->setTime(17, 0), 'completion_rule' => CompletionRule::Submitted,
        ]);
        $forum = Activity::factory()->for($talk)->forum()->create(['title' => 'Course forum', 'completion_rule' => CompletionRule::Submitted]);

        $assignment->gradeItem->update(['weight' => 40, 'max_points' => 100, 'pass_points' => 50]);
        $quiz->gradeItem->update(['weight' => 20, 'max_points' => 10, 'pass_points' => 5]);
        GradeItem::factory()->for($course)->create(['title' => 'Final paper exam', 'weight' => 40]);

        foreach ($questions as [$state, $points, $changes]) {
            Question::factory()->{$state}()->version([...isset($changes['text']) ? ['name' => Str::limit($changes['text'], 60)] : [], 'default_mark' => $points, 'created_by' => $this->teacher->id, ...$changes])
                ->inQuiz($quiz, ['mark' => $points])->create(['created_by' => $this->teacher->id]);
        }

        $handedIn = $assignment->due_at->min(now())->subDay();
        $this->submission($assignment, $amara, SubmissionStatus::Marked, $handedIn);
        // Late when the due date has passed, on time when it has not.
        $this->submission($assignment, $ben, SubmissionStatus::Submitted, $assignment->due_at->addHours(3)->min(now()->subHour()));
        $this->submission($assignment, $chloe, SubmissionStatus::Draft, null);
        $this->submission($assignment, $dev, SubmissionStatus::Submitted, $handedIn->subHours(5));
        Grade::factory()->for($assignment->gradeItem)->for($amara)->create([
            'points' => 72, 'feedback' => $marked, 'graded_by' => $this->teacher->id,
        ]);

        $good = array_column($questions, 3);
        $this->attempt($quiz, $amara, $good, essayPoints: 3);
        $this->attempt($quiz, $ben, $good);
        $this->attempt($quiz, $chloe, array_slice($good, 0, 2), finished: false);
        $this->attempt($quiz, $dev, array_column($questions, 4), essayPoints: 1);

        $this->discussion($forum, $discussion);

        $done = [
            [$amara, [$reading, $website, $download, $assignment, $quiz, $forum]],
            [$ben, [$reading, $download, $assignment, $quiz, $forum]],
            [$chloe, [$reading]],
            [$dev, [$reading, $website, $assignment, $quiz]],
        ];

        foreach ($done as [$student, $activities]) {
            foreach ($activities as $activity) {
                $activity->completions()->create(['user_id' => $student->id, 'completed_at' => now()->subHour()]);
            }
        }

        $course->enrolments()->whereBelongsTo($amara)->update(['completed_at' => now()->subHour()]);
    }

    private function submission(Activity $assignment, User $student, SubmissionStatus $status, mixed $at): void
    {
        Submission::factory()->for($assignment)->for($student)->create([
            'status' => $status,
            'submitted_at' => $at,
            'body' => $status === SubmissionStatus::Draft
                ? 'First notes. Not finished yet.'
                : "This is {$student->name}'s demo answer to \"{$assignment->title}\".\n\nIt is sample text, so there is something to open and mark.",
        ]);
    }

    /** @param  list<array<string, mixed>>  $responses  in question order; missing ones are unanswered */
    private function attempt(Activity $quiz, User $student, array $responses, ?int $essayPoints = null, bool $finished = true): void
    {
        $attempt = QuizAttempt::factory()->for($quiz)->for($student)->create([
            'status' => match (true) {
                ! $finished => AttemptStatus::InProgress,
                $essayPoints === null => AttemptStatus::Submitted,
                default => AttemptStatus::Graded,
            },
            'started_at' => now()->subHours(3),
            'submitted_at' => $finished ? now()->subHours(2) : null,
        ]);

        foreach ($quiz->slots as $index => $slot) {
            $answer = QuizAnswer::factory()->for($attempt, 'attempt')
                ->create(['question_id' => $slot->question_id, 'response' => $responses[$index] ?? null]);

            if ($finished) {
                $points = AnswerMarker::mark($answer->question, $answer->answer_key, (float) $answer->max_points, $answer->response);
                $answer->update([
                    'points' => $points ?? $essayPoints,
                    'marked_by' => $points === null && $essayPoints !== null ? $this->assistant->id : null,
                ]);
            }
        }

        if ($attempt->status === AttemptStatus::Graded) {
            Grade::factory()->for($quiz->gradeItem)->for($student)->create([
                'points' => $attempt->answers->sum('points') / $attempt->answers->sum('max_points') * $quiz->gradeItem->max_points,
            ]);
        }
    }

    /** The General section, the section everyone is on, and a subsection in the astronomy course. */
    private function courseLayout(): void
    {
        $course = Course::firstWhere('code', 'AST-101');
        Section::factory()->for($course)->create(['title' => '', 'position' => 0, 'summary' => 'Start with the first section, then work down the page. Tick things off as you go.']);

        $practise = $course->sections()->firstWhere('title', 'Practise');
        $practise->update(['is_highlighted' => true]);

        $extra = Activity::factory()->for($practise)->create(['type' => SubsectionType::KEY, 'title' => 'Extra practice', 'completion_rule' => 'none']);
        (new SubsectionType)->save($extra, []);
        Activity::factory()->for($extra->subsection()->sole())->page(['body' => 'Find the Moon on three evenings this week. Note the time and how high it is.'])
            ->create(['title' => 'Three evenings with the Moon', 'completion_rule' => 'manual', 'intro' => 'Fifteen minutes, outside.', 'show_description' => true]);
    }

    /** In the writing course Dev's second try at the quiz ran out of time, and Ella gets longer than the rest. */
    private function quizTaking(): void
    {
        $quiz = Course::firstWhere('code', 'WRI-101')->activities()->firstWhere('type', 'quiz');
        [, , , $dev, $ella] = $this->students;

        $quiz->quiz->update(['time_limit_minutes' => 30, 'time_expiry_action' => 'abandon']);
        $quiz->quiz->overrides()->create(['user_id' => $ella->id, 'time_limit_minutes' => 45]);

        $attempt = QuizAttempt::factory()->for($quiz)->for($dev)->create([
            'status' => AttemptStatus::Abandoned,
            'started_at' => now()->subMinutes(100),
            'expires_at' => now()->subMinutes(70),
            'submitted_at' => now()->subMinutes(70),
        ]);

        foreach ($quiz->slots as $slot) {
            QuizAnswer::factory()->for($attempt, 'attempt')->create(['question_id' => $slot->question_id]);
        }
    }

    /** Events, a badge someone has and a few personal choices. */
    private function personalPages(): void
    {
        $course = Course::firstWhere('code', 'AST-101');
        [$amara, $ben] = $this->students;
        $day = now()->startOfDay()->addHours(9);

        CalendarEvent::create(['type' => 'site', 'user_id' => $this->teacher->id, 'title' => 'Library closed for repairs', 'starts_at' => $day->addDays(6)]);
        CalendarEvent::create(['type' => 'course', 'user_id' => $this->teacher->id, 'course_id' => $course->id, 'title' => 'Observing evening', 'location' => 'School roof', 'starts_at' => $day->addDays(3)->addHours(10), 'ends_at' => $day->addDays(3)->addHours(12)]);
        CalendarEvent::create(['type' => 'user', 'user_id' => $amara->id, 'title' => 'Study group', 'starts_at' => $day->addDays(2)]);

        $badge = Badge::create(['course_id' => $course->id, 'created_by' => $this->teacher->id, 'status' => 'active', 'name' => 'Night sky observer', 'description' => 'Joined an observing evening and named five constellations.', 'criteria' => ['manual' => true]]);
        BadgeAward::create(['badge_id' => $badge->id, 'user_id' => $amara->id, 'awarded_by' => $this->teacher->id, 'awarded_at' => now()->subDays(2), 'hash' => Str::random(40)]);

        CourseUserFlag::updateOrCreate(['user_id' => $amara->id, 'course_id' => $course->id], ['starred' => true]);
        $amara->forceFill(['city' => 'Wellington', 'country' => 'NZ', 'description' => 'I like **galaxies** and long walks.', 'interests' => ['Astronomy', 'Hiking']])->save();
        $ben->forceFill(['email_visibility' => 'hidden'])->save();
    }

    /** A grade category and a learning outcome in the astronomy course, and a scale for every course. */
    private function gradebook(): void
    {
        $course = Course::firstWhere('code', 'AST-101');
        $marked = $course->activities()->whereIn('type', ['assignment', 'quiz'])->pluck('id');
        $root = GradeCategory::create(['course_id' => $course->id]);
        $coursework = GradeCategory::create(['course_id' => $course->id, 'parent_id' => $root->id, 'name' => 'Coursework', 'weight' => 60]);
        GradeItem::whereIn('activity_id', $marked)->update(['category_id' => $coursework->id]);

        Scale::create(['name' => 'Taking part', 'words' => ['Rarely', 'Sometimes', 'Often'], 'description' => 'How often somebody joins in.']);
        Outcome::create(['course_id' => $course->id, 'short_name' => 'AST1', 'name' => 'Explains why the Moon has phases'])->activities()->attach($marked);
    }

    /** Two teams in the astronomy course. */
    private function teams(): void
    {
        $course = Course::firstWhere('code', 'AST-101');
        $grouping = $course->groupings()->create(['name' => 'Project teams']);

        foreach (['Team Comet' => [0, 1], 'Team Nova' => [2, 3]] as $name => $members) {
            $group = $course->groups()->create(['name' => $name]);
            $group->members()->attach($this->students->only($members)->pluck('id')->all(), ['added_at' => now()]);
            $grouping->groups()->attach($group);
        }
    }

    /** Group work graded with a rubric: one team has handed in, the other has more time. */
    private function teamPoster(): void
    {
        $course = Course::firstWhere('code', 'AST-101');
        $poster = Activity::factory()->for($course->activities()->firstWhere('type', 'assignment')->section)->assignment([
            'team_submission' => true, 'accepts_text' => true, 'grading_method' => 'rubric',
        ])->create(['title' => 'Team poster: one planet', 'intro' => 'Choose a planet and explain it on one page. One of you hands in for the whole team.', 'due_at' => now()->addDays(3)->setTime(17, 0)]);

        AdvancedGrading::save($poster, 'rubric', [
            'name' => 'Poster rubric', 'description' => null, 'status' => 'ready', 'options' => ['comments' => true, 'show_comments' => true], 'comments' => [],
            'criteria' => array_map(fn (string $title, array $levels) => [
                'title' => $title,
                'levels' => array_map(fn (int $points, string $body) => ['points' => $points, 'body' => $body], array_keys($levels), $levels),
            ], ['Facts', 'Layout'], [
                ['Several mistakes', 'Mostly right', 'All correct, with sources'],
                ['Hard to follow', 'Clear', 'Clear and nice to look at'],
            ]),
        ]);

        [$comet, $nova] = $course->groups()->whereIn('name', ['Team Comet', 'Team Nova'])->orderBy('name')->get()->all();
        Submission::factory()->for($poster)->for($this->students[1])->create([
            'group_id' => $comet->id, 'status' => SubmissionStatus::Submitted, 'submitted_at' => now()->subHours(2),
            'body' => "# Saturn\n\nSaturn is the sixth planet from the Sun. Its rings are mostly ice.",
        ]);
        $poster->assignment->overrides()->create(['group_id' => $nova->id, 'due_at' => now()->addDays(6)->setTime(17, 0)]);
    }

    /** What finishes the astronomy course, and a page that opens after the quiz. */
    private function courseRules(): void
    {
        $course = Course::firstWhere('code', 'AST-101');
        [$essay, $quiz] = $course->activities()->whereIn('type', ['assignment', 'quiz'])->orderBy('type')->get()->all();
        $course->update(['completion_criteria' => ['match' => 'all', 'activities' => ['match' => 'all', 'ids' => [$essay->id, $quiz->id]], 'grade' => 50]]);

        Activity::factory()->for($quiz->section)->page(['body' => 'Find Saturn with binoculars. It looks like a star that is slightly stretched.'])->create([
            'title' => 'A harder observation', 'completion_rule' => 'manual',
            'availability' => ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => [
                ['type' => 'completion', 'activity_id' => $quiz->id, 'state' => 'complete', 'show' => true],
            ]],
        ]);
    }

    /** A text area, a folder, a book and a choice in the astronomy course. */
    private function resources(): void
    {
        $course = Course::firstWhere('code', 'AST-101');
        [$start, $practise, $talk] = $course->sections()->whereIn('title', ['Start here', 'Practise', 'Talk'])->get()->all();
        $add = fn (Section $section, string $type, string $title, array $more = []) => Activity::factory()->for($section)->create(['type' => $type, 'title' => $title, ...$more]);

        $add($start, 'label', 'Before you begin', ['intro' => '**No telescope needed.** Your eyes and a dark spot are enough for the first three weeks.']);

        $folder = $add($start, 'folder', 'Observation records', ['intro' => 'Blank records to print and take outside.']);
        Folder::factory()->create(['activity_id' => $folder->id]);
        foreach (['moon-record.txt' => 'Moon', 'planet-record.txt' => 'Planets', 'how-to-use.txt' => null] as $name => $path) {
            FileStore::store($folder, UploadedFile::fake()->createWithContent($name, "Date:\nTime:\nWhat I saw:\n"), 'folder', $this->teacher)->update(['folder' => $path]);
        }

        $book = $add($practise, 'book', 'A short guide to the night sky');
        Book::factory()->create(['activity_id' => $book->id]);
        foreach ([
            ['Finding your way', 'Face **south** in the northern hemisphere, or **north** in the southern one. Most planets cross that part of the sky.', false],
            ['Let your eyes adjust', 'Wait twenty minutes in the dark. Do not look at your phone.', true],
            ['The Moon', "The Moon rises about fifty minutes later each day.\n\n- New Moon: not visible\n- First quarter: high at sunset\n- Full Moon: rises at sunset", false],
            ['Planets', 'Planets shine steadily. Stars twinkle.', false],
        ] as $position => [$title, $body, $sub]) {
            BookChapter::factory()->create(['activity_id' => $book->id, 'title' => $title, 'body' => $body, 'is_subchapter' => $sub, 'position' => $position]);
        }

        $activity = $add($talk, 'choice', 'Which evening suits you for a group session?', ['intro' => 'Pick one. You can change it later.']);
        $choice = Choice::factory()->offering(['Tuesday' => 0, 'Wednesday' => 0, 'Thursday' => 0])->create(['activity_id' => $activity->id, 'allow_update' => true, 'publish' => 'answered']);
        foreach ([1, 1, 2] as $index => $option) {
            $choice->answers()->create(['choice_option_id' => $choice->options[$option]->id, 'user_id' => $this->students[$index]->id]);
        }
    }

    /** A Database with approved entries, one that waits for approval and a comment. */
    private function sightings(): void
    {
        $section = Course::firstWhere('code', 'AST-101')->sections()->where('title', 'Practise')->sole();
        $activity = Activity::factory()->for($section)->create([
            'type' => 'database', 'title' => 'Our sightings', 'intro' => 'Add what you saw in the sky. Your teacher checks each entry before others see it.',
        ]);
        RecordSet::factory()->create(['activity_id' => $activity->id, 'needs_approval' => true, 'allows_comments' => true, 'sort_descending' => true]);
        Presets::apply($activity, ['fields' => [
            ['type' => 'text', 'name' => 'What I saw', 'is_required' => true],
            ['type' => 'date', 'name' => 'Date', 'is_required' => true],
            ['type' => 'radio', 'name' => 'Seen with', 'choices' => ['Eyes only', 'Binoculars', 'Telescope']],
            ['type' => 'textarea', 'name' => 'Notes'],
        ]]);
        $keys = $activity->refresh()->recordSet->fields->map(fn ($field) => "f{$field->id}");

        foreach ([
            [0, 'Jupiter and two moons', 6, 'Binoculars', 'The moons looked like **tiny stars** in a line.', true],
            [1, 'The Pleiades', 4, 'Eyes only', 'I counted six stars.', true],
            [3, 'A satellite', 1, 'Eyes only', 'It crossed the sky in about four minutes.', false],
        ] as [$student, $what, $daysAgo, $with, $notes, $approved]) {
            $record = Records::save($activity, $this->students[$student], $keys->combine([$what, now()->subDays($daysAgo)->toDateString(), $with, $notes])->all());
            Records::approve($record, $approved);
        }

        Records::comment($activity->recordSet->records()->oldest('id')->firstOrFail(), $this->teacher, 'Well spotted. Look again next week: the moons will have moved.');
    }

    /** A wiki the class writes together, with a changed page, a comment and a link to a page still to be written. */
    private function dictionary(): void
    {
        $section = Course::firstWhere('code', 'AST-101')->sections()->where('title', 'Talk')->sole();
        $activity = Activity::factory()->for($section)->create([
            'type' => 'wiki', 'title' => 'Our sky dictionary', 'intro' => 'Explain a word in your own words, or improve what someone else wrote.',
        ]);
        Wiki::factory()->create(['activity_id' => $activity->id, 'first_page' => 'Words we know']);

        foreach ([
            'Words we know' => [
                [$this->teacher, "Add a word to the list, then follow its link to explain it.\n\n- [[Constellation]]"],
                [$this->students[0], "Add a word to the list, then follow its link to explain it.\n\n- [[Constellation]]\n- [[Eclipse]]"],
            ],
            'Constellation' => [[$this->students[1], 'A pattern of stars that people gave a name, such as **Orion**. See all [[Words we know|our words]].']],
        ] as $title => $versions) {
            $page = WikiPage::create(['activity_id' => $activity->id, 'space' => 'all', 'title' => $title, 'title_key' => WikiPages::key($title)]);

            foreach ($versions as $index => [$by, $body]) {
                $page->versions()->create(['number' => $index + 1, 'user_id' => $by->id, 'body' => $body]);
            }
        }

        WikiPages::comment($page, $this->teacher, 'Clear. Can you add where to find Orion in the sky?');
    }

    /** A Workshop in the assessment phase: four drafts, two assessments each, one of them done. */
    private function peerReview(): void
    {
        $section = Course::firstWhere('code', 'WRI-101')->sections()->where('title', 'Practise')->sole();
        $activity = Activity::factory()->for($section)->create([
            'type' => 'workshop', 'title' => 'Improve each other\'s introduction', 'intro' => 'Share your introduction, then help two classmates to make theirs better.', 'due_at' => now()->subDay(),
        ]);
        $type = new WorkshopType;
        $type->save($activity, [
            'submission_instructions' => 'Paste the introduction of your essay. About 100 words.',
            'assessment_instructions' => 'Read it twice. Say one thing that works and one thing to change.',
        ] + $type->defaults());
        $activity->refresh()->workshop->criteria()->createMany([
            ['description' => 'The main point is clear.', 'position' => 0],
            ['description' => 'The reader learns why it matters.', 'position' => 1],
        ]);

        foreach ([
            ['Why cities need trees', 'Trees cool a street by several degrees. This essay argues that every new road should come with shade.'],
            ['Reading on paper', 'Many students remember more from paper. I will compare three studies and explain what they share.'],
            ['Learning in the morning', 'Schools start early, but young people wake late. This matters because tired students learn less.'],
            ['The value of mistakes', 'A mistake shows what to practise next. I will show how two teachers use mistakes in class.'],
        ] as $index => [$title, $body]) {
            Submissions::save($activity, $this->students[$index], ['title' => $title, 'body' => $body], [], []);
        }

        Phases::change($activity->workshop, WorkshopPhase::Assessment);
        Allocation::random($activity->workshop, ['count' => 2] + Allocation::defaults());
        $done = $activity->workshop->submissions()->oldest('id')->firstOrFail()->assessments()->with('user', 'submission')->firstOrFail();
        [$point, $reason] = $activity->workshop->criteria->modelKeys();
        Grading::assess($done->submission, $done->user, [
            $point => ['points' => 9.0, 'level' => null, 'comment' => 'I knew your point after one sentence.'],
            $reason => ['points' => 6.0, 'level' => null, 'comment' => 'Say who feels the heat most.'],
        ], 'A strong start. One example would make it better.');
    }

    /** An announcements board, a starred discussion, a few messages and a contact request. */
    private function social(): void
    {
        [$amara, $ben, $chloe] = $this->students;
        $course = Course::firstWhere('code', 'AST-101');
        $this->discussion(ForumType::addAnnouncements($course, $course->sections()->firstOrFail()), [
            'Welcome to Astronomy', "The first task is in **week 1**. Bring something warm for the evening session.\n\nSee you there!", [],
        ]);
        Discussion::firstOrFail()->stars()->attach($amara);

        foreach ([
            [$this->teacher, [[$this->teacher, 'Hello Amara, thank you for your question in class. Did the diagram help?'], [$amara, 'Yes, it did. I see it now!']]],
            [$ben, [[$ben, 'Are you coming to the evening session?'], [$ben, 'I can bring my binoculars.']]],
        ] as [$other, $lines]) {
            $conversation = Conversations::between($amara, $other);

            foreach ($lines as [$sender, $body]) {
                $last = $conversation->messages()->create(['sender_id' => $sender->id, 'body' => $body]);
                $conversation->members()->updateExistingPivot($sender->id, ['last_read_id' => $last->id]);
            }

            $conversation->update(['last_message_at' => now()]);
        }

        DB::table('contacts')->insert([
            ['user_id' => $amara->id, 'contact_id' => $ben->id, 'accepted_at' => now(), 'created_at' => now(), 'updated_at' => now()],
            ['user_id' => $chloe->id, 'contact_id' => $amara->id, 'accepted_at' => null, 'created_at' => now(), 'updated_at' => now()],
        ]);
    }

    /** A survey with answers, a glossary with an entry to approve and a practice lesson with two ways through it. */
    private function surveyWordsAndLesson(): void
    {
        $course = Course::firstWhere('code', 'AST-101');
        [$practise, $talk] = $course->sections()->whereIn('title', ['Practise', 'Talk'])->get()->all();
        $add = function (Section $section, string $type, string $title, string $intro, array $settings = []): Activity {
            $activity = Activity::factory()->for($section)->create(['type' => $type, 'title' => $title, 'intro' => $intro]);
            ActivityTypes::get($type)->save($activity, $settings + ActivityTypes::get($type)->defaults());

            return $activity->refresh();
        };

        $survey = $add($talk, 'feedback', 'How is the course going?', 'Three questions. Nobody sees who wrote what.');
        $pace = Questions::add($survey, ['type' => 'rated', 'prompt' => 'How is the pace?', 'is_required' => true, 'options' => ['style' => 'radio', 'choices' => [
            ['id' => 'slow', 'text' => 'Too slow', 'value' => 1], ['id' => 'right', 'text' => 'Just right', 'value' => 3], ['id' => 'fast', 'text' => 'Too fast', 'value' => 5],
        ]]]);
        $liked = Questions::add($survey, ['type' => 'choice', 'prompt' => 'What helped you?', 'options' => ['style' => 'checkbox', 'choices' => [
            ['id' => 'book', 'text' => 'The short guide'], ['id' => 'quiz', 'text' => 'The quiz'], ['id' => 'talk', 'text' => 'Talking with others'],
        ]]]);
        $change = Questions::add($survey, ['type' => 'long_text', 'prompt' => 'What should change?']);
        foreach ([['right', ['book', 'talk'], 'More evenings outside, please.'], ['fast', ['book'], null], ['right', ['quiz'], 'Nothing!']] as $index => [$a, $b, $c]) {
            Responses::send($survey, $this->students[$index], [$pace->id => $a, $liked->id => $b, $change->id => $c]);
        }

        $words = $add($talk, 'glossary', 'Words of the night sky', 'Add a word you met this week.', ['approves_by_default' => false, 'allows_comments' => true, 'display_format' => 'full_author']);
        foreach ([
            [$this->teacher, 'Ecliptic', 'The path the Sun seems to follow across the sky. The planets stay close to it.', ['Sun\'s path']],
            [$this->teacher, 'Magnitude', 'How bright something looks. A **smaller** number is brighter.', []],
            [$this->students[0], 'Terminator', 'The line between day and night on the Moon. Craters are easiest to see there.', []],
        ] as [$by, $concept, $definition, $aliases]) {
            Entries::save($words, $by, null, compact('concept', 'definition', 'aliases') + ['categories' => [], 'is_linked' => false, 'is_case_sensitive' => false, 'is_whole_word' => true]);
        }

        // Practice, so it adds no column to the gradebook.
        $lesson = $add($practise, 'lesson', 'Star or planet?', 'A short practice lesson. Your answers decide what you see next.', ['is_practice' => true, 'shows_progress' => true, 'default_feedback' => true, 'allows_retakes' => true, 'max_tries' => 2]);
        $last = null;
        foreach ([
            ['content', 'Look up', 'Two bright points stand in the west. One twinkles and one does not.', [['text' => 'I want a hint'], ['text' => 'I know this', 'jump' => 'question']]],
            ['content', 'A hint', 'Stars are so far away that our air makes them **twinkle**. Planets are close and shine steadily.', [['text' => 'Go on']]],
            ['choice', 'Which one is the planet?', 'Think about what our air does to the light.', [
                ['text' => 'The steady one', 'points' => 1, 'feedback' => 'Planets are close, so their light stays steady.'],
                ['text' => 'The one that twinkles', 'jump' => 'this', 'feedback' => 'Twinkling is what stars do.'],
            ]],
            ['numeric', 'How many planets?', 'How many planets can you see without a telescope?', [['text' => '5', 'points' => 1, 'feedback' => 'Mercury, Venus, Mars, Jupiter and Saturn.']]],
        ] as [$type, $title, $body, $rows]) {
            $last = Pages::add($lesson->lesson, $last, ['type' => $type, 'title' => $title, 'body' => $body, 'answers' => array_map(fn (array $row) => $row + Pages::row(), $rows)]);
        }
        [$start, , $question] = $lesson->lesson->pages()->get()->all();
        $start->update(['answers' => array_map(fn (array $row) => $row['jump'] === 'question' ? ['jump' => (string) $question->id] + $row : $row, $start->answers)]);
    }

    /** @param  array{string, string, list<array{int|null, string}>}  $content */
    private function discussion(Activity $forum, array $content): void
    {
        [$title, $body, $replies] = $content;
        $at = now()->subDays(3);

        $discussion = Discussion::factory()->for($forum)->for($this->teacher)->pinned()
            ->create(['title' => $title, 'created_at' => $at, 'last_post_at' => $at->copy()->addHours(count($replies))]);
        $opening = Post::factory()->for($discussion)->for($this->teacher)->create(['body' => $body, 'created_at' => $at]);

        foreach ($replies as $index => [$student, $reply]) {
            Post::factory()->for($discussion)->for($student === null ? $this->assistant : $this->students[$student])->create([
                'body' => $reply, 'parent_id' => $opening->id, 'created_at' => $at->copy()->addHours($index + 1),
            ]);
        }
    }
}
