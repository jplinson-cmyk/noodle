<?php

namespace Tests\Feature\Resources;

use App\Content\Outline;
use App\Livewire\Content\CourseIndex;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Link;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;

class DisplayOptionsTest extends ResourcesTestCase
{
    public function test_a_page_shows_its_date_unless_switched_off(): void
    {
        $activity = Activity::factory()->for($this->section)->page(['body' => 'Tides'])->create();
        $this->actingAs($this->person('student'));

        $this->get(route('activities.show', $activity))->assertSee('Last modified:');

        $this->edit($activity)->assertSet('settings.show_modified', true)->set('settings.show_modified', false)
            ->set('settings.show_title', false)->call('save')->assertHasNoErrors();

        $this->assertSame([false, true, false], array_values($activity->page->fresh()->only('show_title', 'show_description', 'show_modified')));
        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))->assertSee('Tides')->assertDontSee('Last modified:');
    }

    public function test_a_file_is_embedded_when_the_browser_can_show_it_and_downloaded_when_not(): void
    {
        $this->actingAs($this->person('student'));

        foreach ([['a.pdf', 'application/pdf', '<iframe src="'], ['b.png', 'image/png', '<img src="'], ['c.mp3', 'audio/mpeg', '<audio src="'], ['d.mp4', 'video/mp4', '<video src="']] as [$name, $mime, $tag]) {
            $activity = $this->activity('file');
            $file = $this->store($activity, $name, $mime);

            $this->get(route('activities.show', $activity))->assertOk()->assertSee($tag, false)->assertSee($name);
            $this->get(route('resources.open', $activity))->assertRedirect(route('activities.show', $activity));
            $this->get(route('files.play', $file))->assertStatus(str_contains($tag, 'o src') ? 200 : 404);
        }

        $activity = $this->activity('file');
        $file = $this->store($activity, 'e.docx', 'application/msword');
        $this->get(route('activities.show', $activity))->assertSee('Download e.docx')->assertDontSee('<iframe', false);
        $this->get(route('resources.open', $activity))->assertRedirect(route('files.download', $file));
    }

    public function test_the_display_setting_decides_where_the_course_page_leads(): void
    {
        $activity = $this->activity('file', ['completion_rule' => 'viewed']);
        $file = $this->store($activity, 'tides.pdf');
        $student = $this->person('student');

        foreach (['download' => route('files.download', $file), 'open' => route('files.show', $file), 'popup' => route('files.show', $file), 'embed' => route('activities.show', $activity)] as $display => $to) {
            $this->edit($activity->fresh())->set('settings.display', $display)->call('save')->assertHasNoErrors();
            $this->assertSame('tides.pdf', $activity->files()->sole()->name);
            $this->actingAs($student)->get(route('resources.open', $activity))->assertRedirect($to);
        }

        $this->assertSame($student->id, ActivityCompletion::sole()->user_id);
        $this->edit($activity)->set('settings.display', 'nonsense')->call('save')->assertHasErrors('settings.display');
    }

    public function test_the_course_index_leads_to_the_same_place_as_the_course_page(): void
    {
        $file = $this->activity('file');
        $this->store($file, 'e.docx', 'application/msword');
        $page = $this->activity('page');

        Livewire::actingAs($this->person('student'))->test(CourseIndex::class, ['course' => $this->course])
            ->assertSeeHtml('href="'.route('resources.open', $file).'"')->assertDontSeeHtml('href="'.route('activities.show', $file).'"')
            ->assertSeeHtml('href="'.route('activities.show', $page).'"');
    }

    public function test_a_download_is_always_saved_and_follows_the_rules_of_the_activity(): void
    {
        $activity = $this->activity('file');
        $file = $this->store($activity, 'tides.pdf');
        $sound = $this->store($this->activity('file', ['is_visible' => false]), 'whale.mp3', 'audio/mpeg');

        $this->get(route('files.download', $file))->assertRedirect(route('login'));
        $this->actingAs($this->person('student'))->get(route('files.download', $file))->assertDownload('tides.pdf')->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->get(route('files.download', $sound))->assertNotFound();
        $this->get(route('files.play', $sound))->assertNotFound();

        $activity->update(['is_visible' => false]);
        $this->get(route('files.download', $file))->assertNotFound();
        $this->get(route('resources.open', $activity))->assertNotFound();
        $this->actingAs($this->person('other'))->get(route('files.download', $file))->assertNotFound();
    }

    public function test_a_player_can_skip_ahead(): void
    {
        $file = $this->store($this->activity('file'), 'whale.mp3', 'audio/mpeg');
        Storage::disk('local')->put($file->path, '0123456789');

        $response = $this->actingAs($this->person('student'))->get(route('files.play', $file), ['Range' => 'bytes=2-4']);

        $response->assertStatus(206)->assertHeader('Content-Range', 'bytes 2-4/10')->assertHeader('Content-Type', 'audio/mpeg');
    }

    public function test_file_facts_show_only_when_asked_for(): void
    {
        $activity = $this->activity('file');
        $this->store($activity, 'tides.pdf');
        $page = fn () => $this->actingAs($this->person('student'))->get(route('activities.show', $activity));

        $page()->assertDontSee('10 KB')->assertDontSee('Uploaded');
        $this->edit($activity)->set('settings.show_size', true)->set('settings.show_type', true)->set('settings.show_date', true)->call('save')->assertHasNoErrors();
        $page()->assertSee('10 KB')->assertSee('PDF')->assertSee('Uploaded');
    }

    public function test_a_missing_file_says_so(): void
    {
        $this->actingAs($this->person('student'))->get(route('activities.show', $this->activity('file')))->assertOk()->assertSee('This file is missing.');
    }

    public function test_a_url_opens_directly_or_is_embedded(): void
    {
        $activity = Activity::factory()->for($this->section)->link(['url' => 'https://example.com/tides'])->create(['completion_rule' => 'viewed']);
        $student = $this->person('student');

        $this->actingAs($student)->get(route('resources.open', $activity))->assertRedirect('https://example.com/tides');
        $this->assertSame($student->id, ActivityCompletion::sole()->user_id);

        $this->edit($activity)->set('settings.display', 'embed')->call('save')->assertHasNoErrors();
        $this->actingAs($student)->get(route('resources.open', $activity))->assertRedirect(route('activities.show', $activity));
        $this->get(route('activities.show', $activity))->assertSee('<iframe src="https://example.com/tides"', false)->assertSee('Open it in a new tab');

        $activity->update(['opens_at' => now()->addDay()]);
        $this->get(route('resources.open', $activity))->assertForbidden()->assertSee('This opens on');
    }

    public function test_youtube_addresses_become_its_player(): void
    {
        foreach ([
            'https://www.youtube.com/watch?v=dQw4w9WgXcQ' => 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
            'https://www.youtube.com/watch?list=x&v=dQw4w9WgXcQ&t=5' => 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
            'https://youtu.be/dQw4w9WgXcQ?si=1' => 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
            'https://example.com/?u=https://youtu.be/dQw4w9WgXcQ' => 'https://example.com/?u=https://youtu.be/dQw4w9WgXcQ',
        ] as $url => $embedded) {
            $this->assertSame($embedded, (new Link(['url' => $url]))->embedUrl());
        }
    }

    public function test_copies_have_their_own_files_and_settings(): void
    {
        $this->add('page')->set('settings.body', 'Coral')->set('settings.image', UploadedFile::fake()->image('reef.png'))
            ->set('settings.image_alt', 'A reef')->set('settings.show_modified', false)->call('save')->assertHasNoErrors();
        $page = Activity::sole();
        $file = $this->activity('file');
        $this->store($file, 'tides.pdf');
        $file->fileResource()->create(['display' => 'open', 'show_size' => true]);
        $link = Activity::factory()->for($this->section)->link(['display' => 'embed'])->create();

        [$pageCopy, $fileCopy, $linkCopy] = array_map(fn (Activity $one) => Outline::duplicate($one->fresh()), [$page, $file, $link]);

        $image = $pageCopy->files()->sole();
        $this->assertNotSame($page->files()->sole()->path, $image->path);
        $this->assertStringContainsString("(/files/{$image->id})", $pageCopy->page->body);
        $this->assertStringNotContainsString("(/files/{$page->files()->sole()->id})", $pageCopy->page->body);
        $this->assertFalse($pageCopy->page->show_modified);
        Storage::disk('local')->assertExists($image->path);

        $this->assertSame('tides.pdf', $fileCopy->files()->sole()->name);
        $this->assertSame(['open', true], [$fileCopy->fileResource->display, $fileCopy->fileResource->show_size]);
        $this->assertSame('embed', $linkCopy->link->display);
    }
}
