<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\File;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<File> */
class FileFactory extends Factory
{
    /** Only the row: nothing is written to the disk. Attach with ->for($submission, 'attachable'). */
    public function definition(): array
    {
        return [
            'attachable_type' => 'activity',
            'attachable_id' => Activity::factory(),
            'collection' => 'content',
            'disk' => 'local',
            'path' => 'files/'.fake()->unique()->uuid(),
            'name' => 'notes.pdf',
            'mime' => 'application/pdf',
            'size' => 1024,
            'uploaded_by' => User::factory(),
        ];
    }
}
