<?php

namespace Tests\Feature\Resources;

use App\Files\FileStore;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\File;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\Feature\Content\ContentTestCase;

abstract class ResourcesTestCase extends ContentTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
    }

    /** @param  array<string, mixed>  $values */
    protected function activity(string $type, array $values = []): Activity
    {
        return Activity::factory()->for($this->section)->create(['type' => $type, ...$values]);
    }

    protected function add(string $type, ?User $as = null): Testable
    {
        return Livewire::actingAs($as ?? $this->person('teacher'))->test(CreateActivity::class, [
            'course' => $this->course, 'section' => $this->section, 'type' => $type,
        ])->set('title', 'New thing');
    }

    protected function edit(Activity $activity): Testable
    {
        return Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity]);
    }

    protected function store(Activity $activity, string $name, string $mime = 'application/pdf', string $collection = 'content', ?string $folder = null): File
    {
        $file = FileStore::store($activity, UploadedFile::fake()->create($name, 10, $mime), $collection, User::factory()->create());
        $file->forceFill(['folder' => $folder])->save();

        return $file;
    }
}
