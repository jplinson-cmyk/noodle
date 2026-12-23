<?php

namespace App\Livewire\Forums\Concerns;

use App\Files\AllowedFile;
use App\Forums\ForumType;
use App\Models\Forum;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;

/** Attachments of a post, within the limits of its forum. */
trait TakesFiles
{
    use WithFileUploads;

    /** @var array<TemporaryUploadedFile> */
    public array $uploads = [];

    public function discardUpload(int $index): void
    {
        unset($this->uploads[$index]);
        $this->uploads = array_values($this->uploads);
        $this->resetValidation();
    }

    /**
     * @param  int  $kept  files the post already has
     * @return array<string, list<mixed>>
     */
    protected function fileRules(Forum $forum, int $kept = 0): array
    {
        return [
            'uploads' => ['array', 'max:'.max(0, $forum->max_attachments - $kept)],
            'uploads.*' => [new AllowedFile($forum->activity->course), 'max:'.$forum->max_attachment_kb],
        ];
    }

    /** @return array<string, string> */
    protected function fileMessages(Forum $forum): array
    {
        return [
            'uploads.max' => trans_choice('{0}Files cannot be attached here.|{1}A post can have one file.|[2,*]A post can have up to :count files.', $forum->max_attachments),
            'uploads.*.max' => __('Each file can be up to :size here.', ['size' => ForumType::sizeLabel($forum->max_attachment_kb)]),
        ];
    }
}
