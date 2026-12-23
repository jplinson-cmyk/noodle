<?php

namespace Tests\Feature\Activities;

use App\Feedback\Questions;
use App\Feedback\Responses;
use App\Glossary\Entries;
use App\Grades\GradeBook;
use App\Lesson\Attempts;
use App\Lesson\Pages;
use App\Models\LessonAnswer;
use App\Modules\Activities\OwnData;

class OwnDataTest extends ActivitiesTestCase
{
    public function test_people_get_what_they_wrote_and_only_released_scores(): void
    {
        foreach (['Secret' => true, 'Named' => false] as $title => $anonymous) {
            $survey = $this->activity('feedback', ['is_anonymous' => $anonymous], ['title' => $title]);
            $item = Questions::add($survey, ['type' => 'short_text', 'prompt' => 'How was it?', 'label' => null, 'is_required' => false, 'options' => []]);
            Responses::send($survey->fresh(), $this->student, [$item->id => 'Good']);
            Responses::send($survey->fresh(), $this->member(), [$item->id => 'Bad']);
        }

        $glossary = $this->activity('glossary', ['allows_comments' => true]);
        $entry = Entries::save($glossary, $this->student, null, [
            'concept' => 'Reef', 'definition' => 'Coral', 'aliases' => [], 'categories' => [], 'is_linked' => false, 'is_case_sensitive' => false, 'is_whole_word' => true,
        ]);
        Entries::comment($entry, $this->student, 'Mine');
        Entries::comment($entry, $this->teacher, 'Not mine');

        $lesson = $this->activity('lesson');
        $page = Pages::add($lesson->lesson, null, ['type' => 'essay', 'title' => 'Essay', 'body' => 'Write', 'answers' => [['id' => 'e', 'points' => 2] + Pages::row()]]);
        $attempt = Attempts::start($lesson->fresh(), $this->student);
        Attempts::look($attempt);
        Attempts::answer($attempt, $page->id, 'My essay');
        Attempts::markEssay(LessonAnswer::whereNotNull('max_points')->sole(), $this->teacher, 1, 'Half way');

        $data = OwnData::of($this->student);
        $this->assertSame(['Named'], array_column($data['feedback_responses'], 'survey'));
        $this->assertSame([['question' => 'How was it?', 'answer' => 'Good']], $data['feedback_responses'][0]['answers']);
        $this->assertSame(['Reef'], array_column($data['glossary_entries'], 'concept'));
        $this->assertSame(['Mine'], array_column($data['glossary_comments'], 'text'));
        $this->assertSame(['50.00', [['question' => 'Essay', 'answer' => ['My essay'], 'feedback' => 'Half way']]], [$data['lesson_attempts'][0]['percent'], $data['lesson_attempts'][0]['answers']]);

        GradeBook::itemFor($lesson)->update(['is_visible' => false]);
        $hidden = OwnData::of($this->student)['lesson_attempts'][0];
        $this->assertSame([null, null], [$hidden['percent'], $hidden['answers'][0]['feedback']]);
    }
}
