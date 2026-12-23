<?php

namespace Tests\Feature\Review;

use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Livewire\Calendar\Imports;
use App\Models\Category;
use App\Models\RecordField;
use App\Models\RecordValue;
use App\Models\User;
use App\Quizzes\Formats\MoodleXml;
use App\Records\Records;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use InvalidArgumentException;
use Livewire\Livewire;
use Tests\Feature\Activities\ActivitiesTestCase;

/** Files and messages from outside that hide what they are: packed, in another alphabet, or changed by hand. */
class V3InputTest extends ActivitiesTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
    }

    public function test_a_calendar_is_never_unpacked_past_its_size_limit(): void
    {
        $unpacks = null;
        Http::fake(function (Request $request, array $options) use (&$unpacks) {
            $unpacks = $options['decode_content'] ?? true;

            return Http::response("BEGIN:VCALENDAR\nEND:VCALENDAR");
        });

        Livewire::actingAs($this->student)->test(Imports::class)
            ->set('name', 'Packed')->set('source', 'https://203.0.114.10/x.ics')->call('add')->assertHasNoErrors();

        $this->assertFalse($unpacks);
    }

    public function test_a_score_message_cannot_hide_a_document_type_in_another_alphabet(): void
    {
        $body = fn (string $type, string $id) => "\xFF\xFE".mb_convert_encoding("{$type}<a><imsx_messageIdentifier>{$id}</imsx_messageIdentifier></a>", 'UTF-16LE', 'UTF-8');
        $send = fn (string $body) => $this->call('POST', route('lti.outcomes'), content: $body)->assertUnauthorized();

        $send($body('', 'plain'))->assertSee('plain'); // the alphabet itself is fine
        $send($body('<!DOCTYPE a [<!ENTITY b "opened">]>', '&b;'))->assertDontSee('opened');
    }

    public function test_a_question_file_cannot_hide_a_document_type_in_another_alphabet(): void
    {
        // In UTF-7 these are "<!" and "&".
        $file = '<?xml version="1.0" encoding="UTF-7"?>+ADwAIQ-DOCTYPE quiz [+ADwAIQ-ENTITY b "opened">]>'
            .'<quiz><question type="essay"><name><text>+ACY-b;</text></name></question></quiz>';

        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('This file has a document type, which is not allowed.');
        MoodleXml::read($file);
    }

    public function test_a_changed_backup_cannot_bring_code_in_as_the_web_address_of_an_entry(): void
    {
        $activity = $this->activity('database');
        $fields = collect(['url', 'date', 'location', 'number'])->map(fn (string $type, int $at) => RecordField::create([
            'activity_id' => $activity->id, 'type' => $type, 'name' => $type, 'position' => $at + 1,
        ]));
        $good = ['https://reef.example/kelp', '2026-03-12', '51.5074, -0.1278', '7.5'];
        $bad = ['javascript:alert(1)', 'tomorrow', 'nowhere', 'tall'];

        foreach (['good', 'changed'] as $entry) {
            Records::save($activity->fresh(), $this->teacher, $fields->mapWithKeys(fn (RecordField $field, int $at) => ["f{$field->id}" => $good[$at]])->all());
        }

        foreach ($fields as $at => $field) {
            RecordValue::where('record_field_id', $field->id)->latest('id')->first()->update(['value' => $bad[$at]]);
        }

        $path = Storage::disk('local')->path('course.zip');
        Writer::write($this->course, $path, people: true, files: false);
        $last = RecordValue::max('id');
        $admin = User::factory()->admin()->create();
        $archive = Archive::open($path);
        [$copy] = Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => 'COPY-1', 'category_id' => Category::factory()->create()->id], true);
        $archive->close();

        $this->assertSame($good, RecordValue::where('id', '>', $last)->orderBy('id')->pluck('value')->all());
        $this->actingAs($admin)->get(route('activities.show', $copy->activities()->sole()))->assertOk()
            ->assertSee('https://reef.example/kelp')->assertDontSee('javascript:alert', false);
    }
}
