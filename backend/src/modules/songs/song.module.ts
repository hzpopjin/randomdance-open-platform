import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharedTerm, Song } from './entities/song.entity';
import { CatalogController } from './catalog.controller';
import { CatalogMediaService } from './catalog-media.service';
import { SongService } from './song.service';

@Module({
  imports: [TypeOrmModule.forFeature([Song, SharedTerm])],
  controllers: [CatalogController],
  providers: [SongService, CatalogMediaService],
  exports: [SongService, CatalogMediaService],
})
export class SongModule {}
