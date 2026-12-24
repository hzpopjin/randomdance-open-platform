import { Controller, Post, Get, Param, Query, Body, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SubmissionService } from './submission.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { param } from '../../common/utils/input';

@UseGuards(AuthGuard('jwt'))
@Controller('requests')
export class SubmissionController {
  constructor(private submissionService: SubmissionService) {}

  @Post()
  create(@CurrentUser('id') userId: number, @Body() body: unknown) {
    return this.submissionService.create(userId, body);
  }

  @Get()
  findMine(@CurrentUser('id') userId: number, @Query() query: PaginationDto) {
    return this.submissionService.findMine(userId, query.page, query.page_size);
  }

  @Get(':id')
  findOne(@CurrentUser('id') userId: number, @Param('id') id: string) {
    return this.submissionService.findById(param(id), userId);
  }
}
