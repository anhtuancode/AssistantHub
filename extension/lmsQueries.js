/**
 * MindX LMS GraphQL Queries & Mutations (captured from lms-api.mindx.edu.vn)
 */
(() => {
  const LMS_GRAPHQL_QUERIES = {
    FIND_INFO_IN_ROLE_BY_ID_MUTATION: `mutation FindInfoInRoleById($payload: FindInfoInRoleByIdCommand!) {
  users {
    findInfoInRoleById(payload: $payload) {
      info
      role
      __typename
    }
    __typename
  }
}`,

    GET_CLASSES_QUERY_BASE: `query GetClasses($search: String, $centre: String, $operatorId: String, $operationMethodId: [String], $openStatus: [String], $centres: [String], $courses: [String], $courseLines: [String], $startDateFrom: Date, $startDateTo: Date, $endDateFrom: Date, $endDateTo: Date, $haveSlotFrom: Date, $haveSlotTo: Date, $statusNotEquals: String, $attendanceCheckedExists: Boolean, $status: String, $statusIn: [String], $attendanceStatus: [String], $studentAttendanceStatus: [String], $teacherAttendanceStatus: [String], $pageIndex: Int!, $itemsPerPage: Int!, $orderBy: String, $teacherId: String, $teacherSlot: [String], $teacherMinPassedSessions: Int, $passedSessionIndex: Int, $unpassedSessionIndex: Int, $haveSlotIn: HaveSlotIn, $comments: ClassCommentQuery) {
  classes(payload: {filter_textSearch: $search, centre_equals: $centre, centre_in: $centres, operatorId_eq: $operatorId, operationMethodId_in: $operationMethodId, teacher_equals: $teacherId, teacherSlots: $teacherSlot, teacherMinPassedSessions: $teacherMinPassedSessions, course_in: $courses, courseLine_in: $courseLines, startDate_gt: $startDateFrom, startDate_lt: $startDateTo, endDate_gt: $endDateFrom, endDate_lt: $endDateTo, haveSlot_from: $haveSlotFrom, haveSlot_to: $haveSlotTo, status_ne: $statusNotEquals, status_in: $statusIn, status_equals: $status, attendanceStatus_in: $attendanceStatus, studentAttendanceStatus_in: $studentAttendanceStatus, teacherAttendanceStatus_in: $teacherAttendanceStatus, attendanceChecked_exists: $attendanceCheckedExists, haveSlot_in: $haveSlotIn, passedSessionIndex: $passedSessionIndex, unpassedSessionIndex: $unpassedSessionIndex, pageIndex: $pageIndex, itemsPerPage: $itemsPerPage, orderBy: $orderBy, comments: $comments, openStatus: $openStatus}) {
    data {
      id
      name
      course {
        id
        name
        shortName
        __typename
      }
      startDate
      endDate
      status
      numberOfSessions
      sessionHour
      slots {
        _id
        date
        startTime
        endTime
        sessionHour
        summary
        teachers {
          _id
          teacher {
            id
            username
            code
            fullName
            __typename
          }
          role {
            id
            name
            shortName
            __typename
          }
          isActive
          __typename
        }
        studentAttendance {
          _id
          student {
            id
            __typename
          }
          status
          comment
          sendCommentStatus
          __typename
        }
        __typename
      }
      students {
        _id
        student {
          id
          __typename
        }
        activeInClass
        __typename
      }
      teachers {
        _id
        teacher {
          id
          username
          code
          fullName
          __typename
        }
        role {
          id
          name
          shortName
          __typename
        }
        isActive
        __typename
      }
      scheduleSettings {
        _id
        date
        startTime
        endTime
        repeated
        __typename
      }
      __typename
    }
    pagination {
      type
      total
      __typename
    }
    __typename
  }
}`,

    GET_CLASSES_QUERY: `query GetClasses($search: String, $centre: String, $operatorId: String, $operationMethodId: [String], $openStatus: [String], $centres: [String], $courses: [String], $courseLines: [String], $startDateFrom: Date, $startDateTo: Date, $endDateFrom: Date, $endDateTo: Date, $haveSlotFrom: Date, $haveSlotTo: Date, $statusNotEquals: String, $attendanceCheckedExists: Boolean, $status: String, $statusIn: [String], $attendanceStatus: [String], $studentAttendanceStatus: [String], $teacherAttendanceStatus: [String], $pageIndex: Int!, $itemsPerPage: Int!, $orderBy: String, $teacherId: String, $teacherSlot: [String], $teacherMinPassedSessions: Int, $passedSessionIndex: Int, $unpassedSessionIndex: Int, $haveSlotIn: HaveSlotIn, $comments: ClassCommentQuery) {
  classes(payload: {filter_textSearch: $search, centre_equals: $centre, centre_in: $centres, operatorId_eq: $operatorId, operationMethodId_in: $operationMethodId, teacher_equals: $teacherId, teacherSlots: $teacherSlot, teacherMinPassedSessions: $teacherMinPassedSessions, course_in: $courses, courseLine_in: $courseLines, startDate_gt: $startDateFrom, startDate_lt: $startDateTo, endDate_gt: $endDateFrom, endDate_lt: $endDateTo, haveSlot_from: $haveSlotFrom, haveSlot_to: $haveSlotTo, status_ne: $statusNotEquals, status_in: $statusIn, status_equals: $status, attendanceStatus_in: $attendanceStatus, studentAttendanceStatus_in: $studentAttendanceStatus, teacherAttendanceStatus_in: $teacherAttendanceStatus, attendanceChecked_exists: $attendanceCheckedExists, haveSlot_in: $haveSlotIn, passedSessionIndex: $passedSessionIndex, unpassedSessionIndex: $unpassedSessionIndex, pageIndex: $pageIndex, itemsPerPage: $itemsPerPage, orderBy: $orderBy, comments: $comments, openStatus: $openStatus}) {
    data {
      id
      name
      course {
        id
        name
        shortName
        __typename
      }
      startDate
      endDate
      status
      numberOfSessions
      sessionHour
      slots {
        _id
        index
        date
        startTime
        endTime
        sessionHour
        summary
        teachers {
          _id
          teacher {
            id
            username
            code
            fullName
            __typename
          }
          role {
            id
            name
            shortName
            __typename
          }
          isActive
          __typename
        }
        studentAttendance {
          _id
          student {
            id
            __typename
          }
          status
          comment
          sendCommentStatus
          commentStatus {
            status
            feedback
            __typename
          }
          commentByAreas {
            content
            type
            commentAreaId
            __typename
          }
          __typename
        }
        __typename
      }
      students {
        _id
        student {
          id
          status
          __typename
        }
        activeInClass
        __typename
      }
      teachers {
        _id
        teacher {
          id
          username
          code
          fullName
          email
          user
          __typename
        }
        role {
          id
          name
          shortName
          __typename
        }
        isActive
        __typename
      }
      scheduleSettings {
        _id
        date
        startTime
        endTime
        repeated
        __typename
      }
      __typename
    }
    pagination {
      type
      total
      __typename
    }
    __typename
  }
}`,

    // Lịch/tiến độ cần vai trò, thời gian và trạng thái nhận xét; schema chấm điểm chỉ đọc khi mở buổi.
    GET_CLASS_ATTENDANCE_QUERY: `query GetClassById($id: ID!) {
  classesById(id: $id) {
    id
    slots {
      _id
      summary
      studentAttendance {
        _id
        student { id }
        status
        comment
        commentByAreas { content }
      }
    }
  }
}`,

    GET_CLASS_EVALUATION_READBACK_QUERY: `query GetClassById($id: ID!) {
  classesById(id: $id) {
    id
    slots {
      _id
      studentAttendance {
        _id
        student { id }
        status
        comment
        commentByAreas {
          commentAreaId grade content type
          checkpoint {
            practiceScore checkpointScore
            checkpointQuestions { id result score }
          }
          demoQuestions { courseProcessDemoDetailId score maxScore }
        }
      }
    }
  }
}`,

    GET_CLASS_SCHEDULE_QUERY: `query GetClassById($id: ID!) {
  classesById(id: $id) {
    id
    name
    status
    startDate
    endDate
    numberOfSessions
    sessionHour
    course { id name shortName numberOfSession courseProcess { id } }
    courseProcessId
    classSites { _id }
    scheduleSettings { _id date startTime endTime repeated }
    teachers {
      teacher { id username code fullName email user }
      role { id name shortName }
      isActive
    }
    slots {
      _id
      index
      date
      startTime
      endTime
      sessionHour
      summary
      teachers {
        teacher { id username code fullName email user }
        role { id name shortName }
        isActive
      }
      teacherAttendance {
        teacher { id username code fullName email user }
        status
      }
      studentAttendance {
        _id
        student { id }
        status
        comment
        sendCommentStatus
        commentStatus { status }
        commentByAreas { content type }
      }
    }
    students {
      student { id status }
      activeInClass
      classSite { _id }
    }
  }
}`,

    GET_CLASS_BY_ID_QUERY: `query GetClassById($id: ID!) {
  classesById(id: $id) {
    id
    name
    level
    rejectNote
    course {
      id
      name
      shortName
      isActive
      numberOfSession
      sessionHour
      description
      minStudents
      maxEnrollSession
      maxStudents
      optimalStudents
      courseProcess {
        id
        isActive
        alwaysShowDefault
        defaultCommentAreas {
          id
          name
          translations {
            key
            value
            locale
            __typename
          }
          fieldName
          type
          slots
          rates {
            value
            commentSamples
            __typename
          }
          checkpoint {
            gradeFrom
            gradeTo
            questions {
              question
              grade
              id
              __typename
            }
            __typename
          }
          sortOrder
          isActive
          isPublic
          isRequired
          guideline
          __typename
        }
        finalSession {
          id
          finalEvaluations {
            id
            title
            alwaysShow
            commentAreas {
              id
              name
              fieldName
              type
              slots
              rates {
                value
                commentSamples
                __typename
              }
              demo {
                id
                title
                maxScore
                contents {
                  id
                  content
                  maxScore
                  __typename
                }
                __typename
              }
              sortOrder
              isActive
              isPublic
              isRequired
              guideline
              __typename
            }
            __typename
          }
          demoScore {
            id
            alwaysShow
            commentAreas {
              id
              name
              fieldName
              type
              slots
              rates {
                value
                commentSamples
                __typename
              }
              demo {
                id
                title
                maxScore
                contents {
                  id
                  content
                  maxScore
                  __typename
                }
                __typename
              }
              sortOrder
              isActive
              isPublic
              isRequired
              guideline
              __typename
            }
            __typename
          }
          __typename
        }
        configEvaluationRank {
          evaluationRanks {
            id
            maxScore
            minScore
            rank
            __typename
          }
          id
          isCalculate
          __typename
        }
        checkpointSessions {
          id
          session
          alwaysShow
          checkpointCommentArea {
            id
            name
            translations {
              key
              value
              locale
              __typename
            }
            fieldName
            type
            slots
            rates {
              value
              commentSamples
              __typename
            }
            checkpoint {
              gradeFrom
              gradeTo
              questions {
                question
                grade
                id
                __typename
              }
              __typename
            }
            sortOrder
            isActive
            isPublic
            isRequired
            guideline
            __typename
          }
          otherComments {
            id
            name
            translations {
              key
              value
              locale
              __typename
            }
            fieldName
            type
            slots
            rates {
              value
              commentSamples
              __typename
            }
            sortOrder
            isActive
            isPublic
            isRequired
            guideline
            __typename
          }
          evaluations {
            id
            title
            alwaysShow
            commentAreas {
              id
              name
              translations {
                key
                value
                locale
                __typename
              }
              fieldName
              type
              slots
              rates {
                value
                commentSamples
                __typename
              }
              sortOrder
              isActive
              isPublic
              isRequired
              guideline
              __typename
            }
            __typename
          }
          __typename
        }
        gradingStandard {
          name
          lowerBound
          __typename
        }
        checkpointGradeTrees {
          slot
          totalCalculationMethod {
            method
            includeSubcategoryItems
            ignoreUngraded
            __typename
          }
          categories {
            id
            name
            parentCategoryId
            weight
            componentType
            calculationMethod {
              method
              includeSubcategoryItems
              ignoreUngraded
              __typename
            }
            items {
              commentAreaId
              weight
              required
              scorePart
              __typename
            }
            __typename
          }
          __typename
        }
        __typename
      }
      __typename
    }
    startDate
    endDate
    status
    centre {
      id
      name
      shortName
      __typename
    }
    openingRoomNo
    numberOfSessions
    numberOfSessionsStatus
    sessionHour
    totalHour
    scheduleSettings { _id date startTime endTime repeated }
    slots {
      _id
      date
      startTime
      endTime
      index
      sessionHour
      teachers {
        _id
        teacher {
          id
          username
          code
          fullName
          email
          user
          __typename
        }
        role {
          id
          name
          shortName
          __typename
        }
        isActive
        __typename
      }
      teacherAttendance {
        _id
        teacher {
          id
          username
          code
          fullName
          email
          user
          __typename
        }
        status
        note
        __typename
      }
      studentAttendance {
        _id
        student {
          id
          fullName
          __typename
        }
        commentStatus {
          feedback
          status
          version
          __typename
        }
        comment
        sendCommentStatus
        status
        commentByAreas {
          grade
          content
          commentAreaId
          type
          courseProcessFinalEvaluationId
          courseProcessFinalEvaluationTitle
          courseProcessDemoId
          checkpoint {
            practiceScore
            checkpointScore
            checkpointQuestions {
              id
              title
              result
              score
              __typename
            }
            __typename
          }
          demoQuestions {
            courseProcessDemoDetailId
            title
            result
            score
            maxScore
            contents {
              courseProcessDemoContentId
              content
              score
              maxScore
              __typename
            }
            __typename
          }
          __typename
        }
        __typename
      }
      summary
      homework
      learningLessonId
      __typename
    }
    students {
      _id
      student {
        id
        fullName
        status
        __typename
      }
      activeInClass
      classSite {
        _id
        name
        __typename
      }
      __typename
    }
    teachers {
      _id
      teacher {
        id
        username
        code
        fullName
        email
        user
        __typename
      }
      role {
        id
        name
        shortName
        __typename
      }
      isActive
      __typename
    }
    classSites {
      _id
      name
      __typename
    }
    courseProcessId
    courseProcess {
      id
      isActive
      alwaysShowDefault
      defaultCommentAreas {
        id
        name
        translations {
          key
          value
          locale
          __typename
        }
        fieldName
        type
        slots
        rates {
          value
          commentSamples
          __typename
        }
        checkpoint {
          gradeFrom
          gradeTo
          questions {
            question
            grade
            id
            __typename
          }
          __typename
        }
        sortOrder
        isActive
        isPublic
        isRequired
        guideline
        __typename
      }
      finalSession {
        id
        finalEvaluations {
          id
          title
          alwaysShow
          commentAreas {
            id
            name
            fieldName
            type
            slots
            rates {
              value
              commentSamples
              __typename
            }
            demo {
              id
              title
              maxScore
              contents {
                id
                content
                maxScore
                __typename
              }
              __typename
            }
            sortOrder
            isActive
            isPublic
            isRequired
            guideline
            __typename
          }
          __typename
        }
        demoScore {
          id
          alwaysShow
          commentAreas {
            id
            name
            fieldName
            type
            slots
            rates {
              value
              commentSamples
              __typename
            }
            demo {
              id
              title
              maxScore
              contents {
                id
                content
                maxScore
                __typename
              }
              __typename
            }
            sortOrder
            isActive
            isPublic
            isRequired
            guideline
            __typename
          }
          __typename
        }
        __typename
      }
      configEvaluationRank {
        evaluationRanks {
          id
          maxScore
          minScore
          rank
          __typename
        }
        id
        isCalculate
        __typename
      }
      checkpointSessions {
        id
        session
        alwaysShow
        checkpointCommentArea {
          id
          name
          translations {
            key
            value
            locale
            __typename
          }
          fieldName
          type
          slots
          rates {
            value
            commentSamples
            __typename
          }
          checkpoint {
            gradeFrom
            gradeTo
            questions {
              question
              grade
              id
              __typename
            }
            __typename
          }
          sortOrder
          isActive
          isPublic
          isRequired
          guideline
          __typename
        }
        otherComments {
          id
          name
          translations {
            key
            value
            locale
            __typename
          }
          fieldName
          type
          slots
          rates {
            value
            commentSamples
            __typename
          }
          sortOrder
          isActive
          isPublic
          isRequired
          guideline
          __typename
        }
        evaluations {
          id
          title
          alwaysShow
          commentAreas {
            id
            name
            translations {
              key
              value
              locale
              __typename
            }
            fieldName
            type
            slots
            rates {
              value
              commentSamples
              __typename
            }
            sortOrder
            isActive
            isPublic
            isRequired
            guideline
            __typename
          }
          __typename
        }
        __typename
      }
      gradingStandard {
        name
        lowerBound
        __typename
      }
      checkpointGradeTrees {
        slot
        totalCalculationMethod {
          method
          includeSubcategoryItems
          ignoreUngraded
          __typename
        }
        categories {
          id
          name
          parentCategoryId
          weight
          componentType
          calculationMethod {
            method
            includeSubcategoryItems
            ignoreUngraded
            __typename
          }
          items {
            commentAreaId
            weight
            required
            scorePart
            __typename
          }
          __typename
        }
        __typename
      }
      __typename
    }
    scoreConfiguration {
      id
      name
      description
      isActive
      courseId
      configurations {
        name
        type
        percentage
        sessionIndex
        __typename
      }
      __typename
    }
    __typename
  }
}`,

    FIND_ALL_WITH_CLASS_QUERY: `query FindAllWithClass($payload: StudentMakeupCommentFilterWithClassInput) {
  findAllWithClass(payload: $payload) {
    id
    classId
    sessionId
    classSiteId
    classMakeupId
    sessionMakeupId
    classSiteMakeupId
    status
    studentId
    content
    sendCommentStatus
    commentStatus {
      status
      version
      feedback
      __typename
    }
    attendance {
      attendanceId
      status
      __typename
    }
    commentByAreas {
      commentAreaId
      grade
      content
      __typename
    }
    __typename
  }
}`,

    FIND_ONE_STUDENT_CHECKPOINT_QUERY: `query FindOneStudentCheckpoint($payload: FindOneStudentCheckpointPayload) {
  findOneStudentCheckpoint(payload: $payload) {
    id
    studentId
    classId
    sessionId
    sessionNumber
    commentAreaId
    commented
    scoreDetail {
      practiceScore
      checkpointScore
      checkpointQuestions {
        title
        score
        result
        id
        __typename
      }
      __typename
    }
    studentSubmissions {
      id
      score
      type
      isDeleted
      __typename
    }
    __typename
  }
}`,

    UPDATE_SLOT_COMMENT_MUTATION: `mutation UpdateSlotComment($payload: UpdateSlotCommentCommand!) {
  classes {
    updateSlotComment(payload: $payload) {
      id
    }
  }
}`,

    FIND_ALL_STUDENT_WORKS_QUERY: `query findAllStudentWorks($studentId: String, $classSessionId: String, $classId: String, $classIds: [String]) {
  findAllStudentWorks(payload: {studentId_equals: $studentId, classSessionId_equals: $classSessionId, classId_equals: $classId, classId_in: $classIds}) {
    data {
      id
      status
      studentId
      classSessionId
      classId
      version
      displayOrder
      latestData {
        title
        thumbnail
        videoUrls
        imageUrl
        attachmentUrls
        comment
        rejectReason
        relatedUrls {
          name
          url
          __typename
        }
        __typename
      }
      createdBy {
        displayName
        __typename
      }
      createdAt
      lastModifiedBy {
        displayName
        __typename
      }
      lastModifiedAt
      __typename
    }
    __typename
  }
}`,

    CREATE_STUDENT_WORK_MUTATION: `mutation CreateStudentWork($payload: CreateStudentWorkCommand!) {
  studentWorks {
    create(payload: $payload) {
      id
      status
      studentId
      classSessionId
      classId
      version
      displayOrder
      latestData {
        title
        thumbnail
        videoUrls
        imageUrl
        attachmentUrls
        comment
        rejectReason
        relatedUrls {
          name
          url
          __typename
        }
        __typename
      }
      createdBy {
        displayName
        __typename
      }
      createdAt
      lastModifiedBy {
        displayName
        __typename
      }
      lastModifiedAt
      __typename
    }
    __typename
  }
}`,

    UPDATE_STUDENT_WORK_MUTATION: `mutation UpdateStudentWork($payload: UpdateStudentWorkCommand!) {
  studentWorks {
    update(payload: $payload) {
      id
      status
      studentId
      classSessionId
      classId
      version
      displayOrder
      latestData {
        title
        thumbnail
        videoUrls
        imageUrl
        attachmentUrls
        comment
        rejectReason
        relatedUrls {
          name
          url
          __typename
        }
        __typename
      }
      createdBy {
        displayName
        __typename
      }
      createdAt
      lastModifiedBy {
        displayName
        __typename
      }
      lastModifiedAt
      __typename
    }
    __typename
  }
}`,

    FIND_ONE_STUDENT_LETTER_QUERY: `query FindOneByCriteria($payload: FindOneByConditionPayload) {
  findOneByCriteria(payload: $payload) {
    id
    studentId
    sourceContent
    content
    classId
    emailTemplateId
    status
    approvedContent
    macros {
      key
      value
      __typename
    }
    __typename
  }
}`,

    GET_EMAIL_TEMPLATES_QUERY: `query GetEmailTemplates($payload: EmailTemplateQuery!) {
  emailTemplates(payload: $payload) {
    data {
      id
      name
      subject
      content
      systemCode
      isActive
      createdBy
      createdAt
      lastModifiedAt
      lastModifiedBy
      __typename
    }
    pagination {
      type
      total
      __typename
    }
    __typename
  }
}`,

    CREATE_STUDENT_LETTERS_MUTATION: `mutation StudentLetters($payload: CreateStudentLettersCommand!) {
  studentLetters {
    create(payload: $payload) {
      id
      studentId
      sourceContent
      content
      classId
      emailTemplateId
      status
      approvedContent
      macros {
        key
        value
        __typename
      }
      __typename
    }
    __typename
  }
}`,

    UPDATE_STUDENT_LETTERS_MUTATION: `mutation StudentLetters($payload: UpdateStudentLettersCommand!) {
  studentLetters {
    update(payload: $payload) {
      id
      studentId
      sourceContent
      content
      classId
      emailTemplateId
      status
      approvedContent
      macros {
        key
        value
        __typename
      }
      __typename
    }
    __typename
  }
}`
  };

  LMS_GRAPHQL_QUERIES.GET_CLASSES_QUERY_MINIMAL = LMS_GRAPHQL_QUERIES.GET_CLASSES_QUERY_BASE
    .replace(/^        teachers \{[\s\S]*?^        \}\n/m, '')
    .replace(/^      teachers \{[\s\S]*?^      \}\n/m, '');

  LMS_GRAPHQL_QUERIES.GET_CLASS_BY_ID_QUERY_BASE = LMS_GRAPHQL_QUERIES.GET_CLASS_BY_ID_QUERY
    .replace(/^[ \t]+email\n[ \t]+user\n/gm, '')
    .replace(/^      teacherAttendance \{[\s\S]*?^      \}\n/m, '')
    .replace(/^    teachers \{[\s\S]*?^    \}\n/m, '')
    .replace(/^    scheduleSettings \{[^\n]*\}\n/m, '');

  LMS_GRAPHQL_QUERIES.GET_CLASS_SCHEDULE_QUERY_BASE = LMS_GRAPHQL_QUERIES.GET_CLASS_SCHEDULE_QUERY
    .replace(/ email user(?= \})/g, '')
    .replace(/^      teacherAttendance \{[\s\S]*?^      \}\n/m, '')
    .replace(/^    teachers \{[\s\S]*?^    \}\n/m, '')
    .replace(/^    scheduleSettings \{[^\n]*\}\n/m, '');

  globalThis.LMS_GRAPHQL_QUERIES = LMS_GRAPHQL_QUERIES;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = LMS_GRAPHQL_QUERIES;
  }
})();
