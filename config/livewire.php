<?php

return [

    /*
    | Livewire's own limit is 12 MB. The real limits are PHP's upload_max_filesize and post_max_size,
    | then the "max_upload_mb" site setting, which App\Files\AllowedFile checks on every stored file.
    */

    'temporary_file_upload' => [
        'rules' => ['required', 'file'],
        // Per person and minute, so nobody fills the disk quickly.
        'middleware' => 'throttle:30,1',
        'preview_mimes' => ['png', 'gif', 'jpg', 'jpeg', 'webp'],
    ],

];
