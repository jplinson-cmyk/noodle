<?php

namespace App\Personal;

use App\Files\FileStore;
use App\Models\File;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Validation\ValidationException;

/** A person's picture: one square file, drawn again so nothing hidden in the original (such as where it was taken) is kept. */
final class Avatar
{
    private const SIZE = 512;

    /** A 12 megapixel phone photo (4032 x 3024) fits. Each pixel takes 4 bytes once open, and PHP often has 128 MB for everything. */
    private const MAX_PIXELS = 12_500_000;

    public static function store(User $user, UploadedFile $picture): void
    {
        [$width, $height] = getimagesize($picture->getRealPath()) ?: [0, 0];
        $image = $width * $height > 0 && $width * $height <= self::MAX_PIXELS ? @imagecreatefromstring($picture->get()) : false;

        if ($image === false) {
            throw ValidationException::withMessages(['picture' => __('This picture could not be opened. Use a smaller JPG, PNG or WebP picture.')]);
        }

        $side = min($width, $height);
        $square = imagecreatetruecolor(self::SIZE, self::SIZE);
        imagefill($square, 0, 0, imagecolorallocate($square, 255, 255, 255)); // JPG has no transparency
        imagecopyresampled($square, $image, 0, 0, intdiv($width - $side, 2), intdiv($height - $side, 2), self::SIZE, self::SIZE, $side, $side);

        $path = tempnam(sys_get_temp_dir(), 'noodle');
        imagejpeg($square, $path, 85);

        try {
            $file = FileStore::store($user, new UploadedFile($path, 'picture.jpg', 'image/jpeg', test: true), 'avatar', $user);
        } finally {
            @unlink($path);
        }

        self::remove($user);
        $user->forceFill(['avatar_file_id' => $file->id])->save();
    }

    public static function remove(User $user): void
    {
        $old = $user->avatar_file_id ? File::find($user->avatar_file_id) : null;
        $user->forceFill(['avatar_file_id' => null, 'avatar_description' => null])->save();

        if ($old) {
            FileStore::delete($old);
        }
    }
}
